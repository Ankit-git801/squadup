// The concierge workflow. A fixed, bounded sequence of five tools:
//
//   parse_goal -> search_candidates -> score_matches -> draft_intro + suggest_roles
//
// It reads data and produces a proposal. It has no tool that sends, invites or writes anything
// the user can see; that only happens when the user approves the proposal (agent.service.js).
// At most 3 LLM calls per run. With no LLM at all it still completes, using the fallbacks.
import { parseGoal } from './tools/parseGoal.js';
import { searchCandidates } from './tools/searchCandidates.js';
import { scoreMatches } from './tools/scoreMatches.js';
import { draftIntro, templateIntro } from './tools/draftIntro.js';
import { suggestRoles } from './tools/suggestRoles.js';
import { WEIGHTS } from './scoring.js';

async function step(trace, tool, label, usesLlm, fn) {
  const started = performance.now();
  const out = await fn();
  trace.push({
    tool,
    label,
    detail: out.detail,
    // 'code' = deterministic step; 'llm' = model answered; 'fallback' = model unavailable, rules used.
    mode: usesLlm ? out.mode : 'code',
    ms: Math.round(performance.now() - started),
  });
  return out.value;
}

/**
 * @param input { goal, requester (full profile), catalogue, excludeIds, projectRoles }
 * @returns the proposal body stored in agent_proposals.result
 */
export async function runConcierge({ goal, requester, catalogue, excludeIds, projectRoles }) {
  const trace = [];

  const requirement = await step(trace, 'parse_goal', 'Understanding your goal', true, async () => {
    const out = await parseGoal({ goal, catalogue, projectRoles });
    return { value: out.requirement, mode: out.mode, detail: out.note };
  });

  const pools = await step(trace, 'search_candidates', 'Searching student profiles', false, async () => {
    const value = await searchCandidates({ roles: requirement.roles, excludeIds, catalogue });
    const unique = new Set(value.flatMap((p) => p.candidates.map((c) => c.id))).size;
    const widened = value.filter((p) => p.relaxed).length;
    return { value, detail: `Found ${unique} student${unique === 1 ? '' : 's'} with relevant skills${widened ? `, widened the search for ${widened} role${widened === 1 ? '' : 's'}` : ''}` };
  });

  const roles = await step(trace, 'score_matches', 'Scoring and ranking matches', false, async () => {
    const value = scoreMatches({ pools, domain: requirement.domain, requesterAvailability: requester.availability });
    const filled = value.filter((r) => r.pick).length;
    return { value, detail: `Picked the best match for ${filled} of ${value.length} role${value.length === 1 ? '' : 's'}` };
  });

  const picks = roles.filter((r) => r.pick).map((r) => ({
    userId: r.pick.user.id, name: r.pick.user.name, role: r.role, matchedSkills: r.pick.matchedSkills,
  }));

  // The last two tools do not depend on each other, so they run at the same time.
  const [drafts, plan] = await Promise.all([
    step(trace, 'draft_intro', 'Drafting intro messages', true, async () => {
      const out = await draftIntro({ requester, goal, domain: requirement.domain, recipients: picks });
      return { value: out.drafts, mode: out.mode, detail: `Wrote ${out.drafts.size} draft${out.drafts.size === 1 ? '' : 's'} for you to review` };
    }),
    step(trace, 'suggest_roles', 'Suggesting role split and next steps', true, async () => {
      const out = await suggestRoles({ requester, goal, members: picks });
      return { value: out, mode: out.mode, detail: `Planned roles for ${out.roleSplit.length} people and ${out.nextSteps.length} next steps` };
    }),
  ]);

  // Alternates get a template draft up front so swapping a person in the UI needs no extra call.
  const withDrafts = roles.map((r) => ({
    ...r,
    pick: r.pick && { ...r.pick, draft: drafts.get(r.pick.user.id) },
    alternates: r.alternates.map((a) => ({
      ...a,
      draft: templateIntro({ requester, domain: requirement.domain, recipient: { name: a.user.name, role: r.role, matchedSkills: a.matchedSkills } }),
    })),
  }));

  return {
    requirement,
    weights: WEIGHTS,
    roles: withDrafts,
    roleSplit: plan.roleSplit,
    nextSteps: plan.nextSteps,
    trace,
    llmUsed: trace.some((t) => t.mode === 'llm'),
  };
}
