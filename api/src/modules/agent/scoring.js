// The matching score. Pure functions, no database, no LLM: this file is the complete answer
// to "why did it pick this person?".

export const WEIGHTS = Object.freeze({ skill: 0.5, availability: 0.2, interest: 0.2, experience: 0.1 });

/** Shared free slots that count as "fully available" for a hackathon-sized project. */
const SLOTS_NEEDED = 4;

const round2 = (n) => Math.round(n * 100) / 100;
// Parts keep 4 decimals so re-weighting them in the UI reproduces the stored score exactly.
const round4 = (n) => Math.round(n * 10000) / 10000;
const slotKey = (s) => `${s.day}:${s.slot}`;

/**
 * Score one candidate for one role.
 * @param candidate { skills:[{name}], availability:[{day,slot}], interests:[string], experienceLevel:1..5 }
 * @param requirement { skills:[string], domain:string, requesterAvailability:[{day,slot}] }
 * @param weights optional override of WEIGHTS (used by the "what if" sliders)
 */
export function scoreCandidate(candidate, requirement, weights = WEIGHTS) {
  const wanted = requirement.skills.map((s) => s.toLowerCase());
  const has = new Map(candidate.skills.map((s) => [s.name.toLowerCase(), s.name]));
  const matchedSkills = wanted.filter((s) => has.has(s)).map((s) => has.get(s));
  const skill = wanted.length ? matchedSkills.length / wanted.length : 0;

  const requesterSlots = new Set((requirement.requesterAvailability || []).map(slotKey));
  const sharedSlots = candidate.availability.filter((s) => requesterSlots.has(slotKey(s))).length;
  // If the requester has not posted availability we cannot compare, so everyone gets a neutral 0.5.
  const availability = requesterSlots.size
    ? Math.min(1, sharedSlots / Math.min(SLOTS_NEEDED, requesterSlots.size))
    : 0.5;

  const domain = requirement.domain;
  const interest = domain === 'general' ? 0.5 : candidate.interests.includes(domain) ? 1 : 0;

  const experience = (candidate.experienceLevel - 1) / 4;

  const total = weights.skill * skill + weights.availability * availability
    + weights.interest * interest + weights.experience * experience;

  return {
    score: round2(total),
    breakdown: {
      skill: round4(skill),
      availability: round4(availability),
      interest: round4(interest),
      experience: round4(experience),
    },
    matchedSkills,
    sharedSlots,
    reasons: buildReasons({ matchedSkills, wanted, sharedSlots, requesterSlots, interest, domain, candidate }),
  };
}

function buildReasons({ matchedSkills, wanted, sharedSlots, requesterSlots, interest, domain, candidate }) {
  const reasons = [];
  reasons.push(matchedSkills.length
    ? `Has ${matchedSkills.join(', ')} (${matchedSkills.length} of ${wanted.length} skills needed)`
    : 'Has none of the listed skills');
  if (requesterSlots.size) reasons.push(`${sharedSlots} free slot${sharedSlots === 1 ? '' : 's'} in common with you`);
  if (domain !== 'general') reasons.push(interest ? `Interested in ${domain}` : `Has not listed ${domain} as an interest`);
  reasons.push(`Experience level ${candidate.experienceLevel} of 5`);
  return reasons;
}

/** Highest score first; ties broken by name, then id, so the same input always gives the same order. */
export function rankCandidates(candidates, requirement, weights = WEIGHTS) {
  return candidates
    .map((c) => ({ candidate: c, ...scoreCandidate(c, requirement, weights) }))
    .sort((a, b) => b.score - a.score || a.candidate.name.localeCompare(b.candidate.name) || String(a.candidate.id).localeCompare(String(b.candidate.id)));
}

/**
 * Fill roles in the order given. Each role takes its best-ranked person who has not already
 * been picked for an earlier role; the next `alternateCount` become swap options.
 * @param rankedByRole [{ role, skills, ranked:[...] }]
 */
export function assignRoles(rankedByRole, alternateCount = 2) {
  const picked = new Set();
  const withPicks = rankedByRole.map((r) => {
    const pick = r.ranked.find((x) => !picked.has(x.candidate.id) && x.matchedSkills.length > 0) || null;
    if (pick) picked.add(pick.candidate.id);
    return { ...r, pick };
  });
  return withPicks.map(({ ranked, pick, ...role }) => ({
    ...role,
    pick,
    alternates: ranked
      .filter((x) => !picked.has(x.candidate.id) && x.matchedSkills.length > 0)
      .slice(0, alternateCount),
  }));
}
