// Tool 3: rank candidates per role and pick a team. No LLM: see scoring.js.
import { rankCandidates, assignRoles } from '../scoring.js';

const toMatch = (m) => m && {
  user: {
    id: m.candidate.id,
    name: m.candidate.name,
    headline: m.candidate.headline,
    experienceLevel: m.candidate.experienceLevel,
    skills: m.candidate.skills.map((s) => s.name),
    githubUrl: m.candidate.githubUrl || '',
    linkedinUrl: m.candidate.linkedinUrl || '',
  },
  score: m.score,
  breakdown: m.breakdown,
  matchedSkills: m.matchedSkills,
  sharedSlots: m.sharedSlots,
  reasons: m.reasons,
};

export function scoreMatches({ pools, domain, requesterAvailability }) {
  const ranked = pools.map((p) => ({
    role: p.role,
    skills: p.skills,
    ranked: rankCandidates(p.candidates, { skills: p.skills, domain, requesterAvailability }),
  }));
  return assignRoles(ranked).map((r) => ({
    role: r.role,
    skills: r.skills,
    pick: toMatch(r.pick),
    alternates: r.alternates.map(toMatch),
  }));
}
