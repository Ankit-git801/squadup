import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreCandidate, rankCandidates, assignRoles, WEIGHTS } from '../src/modules/agent/scoring.js';

const person = (over = {}) => ({
  id: over.id || 'u1',
  name: over.name || 'Asha',
  skills: (over.skills || ['React']).map((name) => ({ name })),
  availability: over.availability || [],
  interests: over.interests || [],
  experienceLevel: over.experienceLevel || 1,
});
const slots = (n) => Array.from({ length: n }, (_, i) => ({ day: i, slot: 0 }));

test('weights add up to 1', () => {
  assert.ok(Math.abs(Object.values(WEIGHTS).reduce((a, b) => a + b, 0) - 1) < 1e-9);
});

test('a perfect candidate scores 1 and a non-match scores 0', () => {
  const requirement = { skills: ['React', 'TypeScript'], domain: 'fintech', requesterAvailability: slots(4) };
  const perfect = scoreCandidate(person({ skills: ['React', 'TypeScript'], availability: slots(4), interests: ['fintech'], experienceLevel: 5 }), requirement);
  assert.equal(perfect.score, 1);
  const none = scoreCandidate(person({ skills: ['Figma'] }), requirement);
  assert.equal(none.score, 0);
  assert.deepEqual(none.matchedSkills, []);
});

test('each part of the breakdown follows the documented formula', () => {
  const requirement = { skills: ['React', 'TypeScript'], domain: 'fintech', requesterAvailability: slots(4) };
  const result = scoreCandidate(person({ skills: ['react'], availability: slots(2), interests: ['ai'], experienceLevel: 3 }), requirement);
  assert.deepEqual(result.breakdown, { skill: 0.5, availability: 0.5, interest: 0, experience: 0.5 });
  // 0.5*0.5 + 0.2*0.5 + 0.2*0 + 0.1*0.5
  assert.equal(result.score, 0.4);
  assert.equal(result.sharedSlots, 2);
});

test('skill matching ignores case and reports the canonical name', () => {
  const result = scoreCandidate(person({ skills: ['Node.js'] }), { skills: ['node.js'], domain: 'general', requesterAvailability: [] });
  assert.deepEqual(result.matchedSkills, ['Node.js']);
});

test('availability is neutral when the requester posted none, and capped at 1', () => {
  const base = { skills: ['React'], domain: 'general' };
  assert.equal(scoreCandidate(person({ availability: slots(7) }), { ...base, requesterAvailability: [] }).breakdown.availability, 0.5);
  assert.equal(scoreCandidate(person({ availability: slots(7) }), { ...base, requesterAvailability: slots(7) }).breakdown.availability, 1);
});

test('ranking is highest score first with a stable tie-break by name', () => {
  const requirement = { skills: ['React'], domain: 'general', requesterAvailability: [] };
  const ranked = rankCandidates([
    person({ id: 'b', name: 'Bela' }), person({ id: 'a', name: 'Arun' }), person({ id: 'c', name: 'Chand', experienceLevel: 5 }),
  ], requirement);
  assert.deepEqual(ranked.map((r) => r.candidate.id), ['c', 'a', 'b']);
});

test('one person is never picked for two roles, and non-matches are never picked', () => {
  const star = person({ id: 'star', name: 'Star', skills: ['React', 'Node.js'], experienceLevel: 5 });
  const other = person({ id: 'other', name: 'Other', skills: ['Node.js'] });
  const designer = person({ id: 'des', name: 'Des', skills: ['Figma'] });
  const req = (skills) => ({ skills, domain: 'general', requesterAvailability: [] });
  const roles = assignRoles([
    { role: 'Frontend', skills: ['React'], ranked: rankCandidates([star, other, designer], req(['React'])) },
    { role: 'Backend', skills: ['Node.js'], ranked: rankCandidates([star, other, designer], req(['Node.js'])) },
    { role: 'ML', skills: ['Python'], ranked: rankCandidates([star, other, designer], req(['Python'])) },
  ]);
  assert.equal(roles[0].pick.candidate.id, 'star');
  assert.equal(roles[1].pick.candidate.id, 'other');
  assert.equal(roles[2].pick, null);
  assert.ok(roles.every((r) => r.alternates.every((a) => !['star', 'other'].includes(a.candidate.id))));
});
