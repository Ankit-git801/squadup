import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGoalWithKeywords, parseGoal } from '../src/modules/agent/tools/parseGoal.js';
import { setLlmOverride } from '../src/modules/agent/llm/index.js';

const catalogue = [
  { name: 'React', category: 'Frontend' }, { name: 'TypeScript', category: 'Frontend' }, { name: 'HTML/CSS', category: 'Frontend' },
  { name: 'JavaScript', category: 'Frontend' }, { name: 'Java', category: 'Backend' }, { name: 'Node.js', category: 'Backend' },
  { name: 'PostgreSQL', category: 'Backend' }, { name: 'REST APIs', category: 'Backend' },
  { name: 'Pitching', category: 'Business' }, { name: 'Public Speaking', category: 'Business' }, { name: 'Market Research', category: 'Business' },
  { name: 'Figma', category: 'Design' }, { name: 'UI/UX Design', category: 'Design' }, { name: 'Prototyping', category: 'Design' },
];

test('the demo sentence becomes three roles in fintech', () => {
  const out = parseGoalWithKeywords('Build my team for a fintech hack (need React + backend + pitch)', catalogue);
  assert.equal(out.domain, 'fintech');
  assert.deepEqual(out.roles.map((r) => r.role), ['Frontend developer', 'Backend developer', 'Pitch & business lead']);
  assert.deepEqual(out.roles[0].skills, ['React'], 'a named skill is matched on exactly');
  assert.deepEqual(out.roles[1].skills, ['Node.js', 'PostgreSQL', 'REST APIs'], 'a named role uses its default skills');
});

test('skills match as whole words: JavaScript does not imply Java', () => {
  const out = parseGoalWithKeywords('Looking for someone good at JavaScript', catalogue);
  assert.deepEqual(out.roles, [{ role: 'Frontend developer', skills: ['JavaScript'] }]);
});

test('a vague goal falls back to the project\'s open roles, then to a starter team', async () => {
  setLlmOverride(null);
  const withProject = await parseGoal({ goal: 'please find me people', catalogue, projectRoles: [{ role: 'Designer', skills: ['Figma'] }] });
  assert.deepEqual(withProject.requirement.roles, [{ role: 'Designer', skills: ['Figma'] }]);
  const bare = await parseGoal({ goal: 'please find me people', catalogue });
  assert.equal(bare.requirement.roles.length, 3);
  assert.equal(bare.mode, 'fallback');
});

test('LLM output is forced into the catalogue; junk is dropped', async (t) => {
  t.after(() => setLlmOverride(null));
  setLlmOverride(async () => ({
    domain: 'not-a-domain',
    roles: [
      { role: 'Frontend developer', skills: ['react', 'Mind Reading', 'TypeScript', 'HTML/CSS', 'JavaScript'] },
      { role: 'Wizard', skills: ['Spellcasting'] },
    ],
  }));
  const out = await parseGoal({ goal: 'anything at all here', catalogue });
  assert.equal(out.mode, 'llm');
  assert.equal(out.requirement.domain, 'general');
  assert.deepEqual(out.requirement.roles, [{ role: 'Frontend developer', skills: ['React', 'TypeScript', 'HTML/CSS'] }]);
});

test('if the LLM fails, the keyword parser answers instead', async (t) => {
  t.after(() => setLlmOverride(null));
  setLlmOverride(async () => null);
  const out = await parseGoal({ goal: 'need a designer for my edtech idea', catalogue });
  assert.equal(out.mode, 'fallback');
  assert.equal(out.requirement.domain, 'edtech');
  assert.equal(out.requirement.roles[0].role, 'Designer');
});
