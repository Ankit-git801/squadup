// Tool 1: turn the user's sentence into a structured requirement.
// LLM when available; a keyword parser otherwise. Either way the output is forced into the
// skill catalogue, so later tools only ever see known skills.
import { z } from 'zod';
import { llm } from '../llm/index.js';
import { DOMAIN_KEYWORDS, ROLE_TEMPLATES, DEFAULT_ROLES, MAX_ROLES, MAX_SKILLS_PER_ROLE } from '../catalogue.js';

const DOMAINS = ['fintech', 'healthtech', 'edtech', 'ai', 'climate', 'gaming', 'social', 'ecommerce', 'general'];

const llmSchema = z.object({
  domain: z.enum(DOMAINS),
  roles: z.array(z.object({ role: z.string(), skills: z.array(z.string()) })),
});

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Catalogue skills named in the text, matched as whole words ("Java" does not match "JavaScript"). */
function mentionedSkills(text, catalogue) {
  return catalogue.filter((s) => new RegExp(`(^|[^a-z0-9+#.])${escapeRegex(s.name.toLowerCase())}($|[^a-z0-9+#])`).test(text));
}

export function parseGoalWithKeywords(goal, catalogue) {
  // Punctuation becomes spaces so "AI," and "(backend)" match; characters used in skill names are kept.
  const text = ` ${goal.toLowerCase().replace(/[^a-z0-9+#./-]+/g, ' ')} `;
  const domain = DOMAIN_KEYWORDS.find(([words]) => words.some((w) => text.includes(w)))?.[1] || 'general';

  const mentioned = mentionedSkills(text, catalogue);
  const roles = [];
  for (const template of ROLE_TEMPLATES) {
    const named = mentioned.filter((s) => s.category === template.category).map((s) => s.name);
    const triggered = template.triggers.some((t) => text.includes(t));
    if (!named.length && !triggered) continue;
    // If the user named skills ("need React"), match on exactly those. Otherwise ("need backend")
    // use the role's default skills.
    const skills = (named.length ? named : template.skills).slice(0, MAX_SKILLS_PER_ROLE);
    roles.push({ role: template.role, skills });
  }
  return { domain, roles: roles.slice(0, MAX_ROLES) };
}

function defaultRoles() {
  return ROLE_TEMPLATES.filter((t) => DEFAULT_ROLES.includes(t.category)).map((t) => ({ role: t.role, skills: t.skills }));
}

/** Keep only catalogue skills (canonical spelling), drop empty roles, enforce the caps. */
function sanitise(parsed, catalogue) {
  const canonical = new Map(catalogue.map((s) => [s.name.toLowerCase(), s.name]));
  const roles = [];
  for (const r of parsed.roles || []) {
    const skills = [...new Set((r.skills || []).map((s) => canonical.get(String(s).toLowerCase())).filter(Boolean))]
      .slice(0, MAX_SKILLS_PER_ROLE);
    const role = String(r.role || '').trim().slice(0, 50);
    // Role names identify a role in the proposal, so a repeated name is dropped.
    const repeated = roles.some((x) => x.role.toLowerCase() === role.toLowerCase());
    if (role && skills.length && !repeated) roles.push({ role, skills });
  }
  return { domain: DOMAINS.includes(parsed.domain) ? parsed.domain : 'general', roles: roles.slice(0, MAX_ROLES) };
}

/**
 * @param goal the user's request
 * @param catalogue [{ name, category }]
 * @param projectRoles unfilled roles of the project the user is building for, if any
 * @returns { requirement: { domain, roles }, mode: 'llm' | 'fallback', note }
 */
export async function parseGoal({ goal, catalogue, projectRoles = [] }) {
  let requirement = null;
  let mode = 'fallback';

  if (llm.enabled) {
    const answer = await llm.structured({
      name: 'parse_goal',
      schema: llmSchema,
      system: 'You turn a student\'s request for hackathon teammates into a structured requirement. '
        + 'Only use skills from the provided catalogue, spelled exactly as given. '
        + `Give each role at most ${MAX_SKILLS_PER_ROLE} skills, most important first, and list at most ${MAX_ROLES} roles. `
        + 'List only roles the student still needs to find, not a role they say they will do themselves.',
      prompt: `Skill catalogue: ${catalogue.map((s) => s.name).join(', ')}\n\nDomains: ${DOMAINS.join(', ')}\n\nRequest: """${goal}"""`,
    });
    if (answer) {
      const clean = sanitise(answer, catalogue);
      if (clean.roles.length) {
        requirement = clean;
        mode = 'llm';
      }
    }
  }

  requirement ??= sanitise(parseGoalWithKeywords(goal, catalogue), catalogue);

  let note = `Understood ${requirement.roles.length} role${requirement.roles.length === 1 ? '' : 's'} in ${requirement.domain}`;
  if (!requirement.roles.length) {
    // Nothing specific in the sentence: fall back to what the project still needs, then to a sensible default.
    const open = sanitise({ domain: requirement.domain, roles: projectRoles }, catalogue).roles;
    requirement.roles = open.length ? open : defaultRoles();
    note = open.length ? 'No roles named, using the open roles of your project' : 'No roles named, suggesting a balanced starter team';
  }
  return { requirement, mode, note };
}
