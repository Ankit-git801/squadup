// Tool 2: fetch the candidate pool for each role from the database. No LLM.
import { usersRepo } from '../../users/users.repo.js';

/**
 * @returns [{ role, skills, candidates, relaxed }] - `relaxed` is true when nobody had the exact
 * skills and the search was widened once to the same skill categories.
 */
export async function searchCandidates({ roles, excludeIds, catalogue }) {
  const categoryOf = new Map(catalogue.map((s) => [s.name, s.category]));
  const results = [];
  for (const role of roles) {
    let candidates = await usersRepo.findCandidatesBySkills(role.skills, excludeIds);
    let relaxed = false;
    if (!candidates.length) {
      const categories = new Set(role.skills.map((s) => categoryOf.get(s)));
      const widened = catalogue.filter((s) => categories.has(s.category)).map((s) => s.name);
      candidates = await usersRepo.findCandidatesBySkills(widened, excludeIds);
      relaxed = true;
      if (candidates.length) role = { ...role, skills: widened.slice(0, 6) };
    }
    results.push({ role: role.role, skills: role.skills, candidates, relaxed });
  }
  return results;
}
