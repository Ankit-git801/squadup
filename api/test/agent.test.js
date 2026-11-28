// End-to-end tests of the approval gate, through real HTTP against a real (in-memory) database.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApi } from './helpers.js';
import { setPushSender } from '../src/modules/notifications/push.js';
import { db } from '../src/db/index.js';

let api;
let demo;
const pushed = [];
const GOAL = 'Build my team for a fintech hack (need React + backend + pitch)';

const count = async (table) => (await db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;

before(async () => {
  api = await startTestApi();
  demo = await api.login();
  setPushSender(async (messages) => pushed.push(...messages));
});
after(() => api.stop());

test('running the agent creates a pending proposal and sends nothing', async () => {
  const res = await api.call('POST', '/agent/run', { token: demo.token, body: { goal: GOAL } });
  assert.equal(res.status, 201);
  assert.equal(res.body.status, 'pending');
  const { result } = res.body;
  assert.deepEqual(result.trace.map((t) => t.tool), ['parse_goal', 'search_candidates', 'score_matches', 'draft_intro', 'suggest_roles']);
  assert.equal(result.roles.length, 3);
  for (const role of result.roles) {
    assert.ok(role.pick, `${role.role} has a pick`);
    assert.ok(role.pick.draft.length > 20);
    assert.ok(role.pick.reasons.length >= 2, 'every pick explains why');
    assert.notEqual(role.pick.user.id, demo.user.id, 'never suggests the requester');
    assert.equal(role.pick.user.email, undefined, 'never leaks email addresses');
  }
  const pickIds = result.roles.map((r) => r.pick.user.id);
  assert.equal(new Set(pickIds).size, pickIds.length, 'no one is picked twice');

  assert.equal(await count('messages'), 0);
  assert.equal(await count('notifications'), 0);
  assert.equal(await count("team_members WHERE status = 'invited'"), 0);
  assert.equal(pushed.length, 0);
});

test('the same goal always produces the same picks', async () => {
  const a = await api.call('POST', '/agent/run', { token: demo.token, body: { goal: GOAL } });
  const b = await api.call('POST', '/agent/run', { token: demo.token, body: { goal: GOAL } });
  const ids = (r) => r.body.result.roles.map((x) => [x.pick.user.id, x.pick.score]);
  assert.deepEqual(ids(a), ids(b));
});

test('approve sends exactly the approved messages, once', async () => {
  const run = await api.call('POST', '/agent/run', { token: demo.token, body: { goal: GOAL } });
  const proposal = run.body;
  const [first, second] = proposal.result.roles;
  // The user edits one message and swaps the second role to an alternate.
  const picks = [
    { role: first.role, userId: first.pick.user.id, message: 'Edited by the user before sending.' },
    { role: second.role, userId: second.alternates[0].user.id, message: second.alternates[0].draft },
  ];
  const before = await count('messages');

  const res = await api.call('POST', `/agent/proposals/${proposal.id}/approve`, { token: demo.token, body: { picks, projectTitle: 'PayPal for hostels' } });
  assert.equal(res.status, 200);
  assert.equal(res.body.invitesSent, 2);
  assert.equal(await count('messages'), before + 2);

  const sent = await api.call('GET', '/messages?box=sent', { token: demo.token });
  assert.ok(sent.body.items.some((m) => m.body === 'Edited by the user before sending.' && m.aiDrafted));

  const project = await api.call('GET', `/projects/${res.body.projectId}`, { token: demo.token });
  assert.equal(project.body.title, 'PayPal for hostels');
  assert.deepEqual(project.body.members.map((m) => m.status).sort(), ['active', 'invited', 'invited']);

  // A double tap or a retry must not send again.
  const again = await api.call('POST', `/agent/proposals/${proposal.id}/approve`, { token: demo.token, body: { picks } });
  assert.equal(again.status, 409);
  assert.equal(await count('messages'), before + 2);
});

test('approve cannot be used to message people the agent did not suggest', async () => {
  const run = await api.call('POST', '/agent/run', { token: demo.token, body: { goal: GOAL } });
  const role = run.body.result.roles[0];
  const offered = new Set([role.pick, ...role.alternates].map((m) => m.user.id));
  const people = await api.call('GET', '/users?limit=50', { token: demo.token });
  const stranger = people.body.items.find((u) => !offered.has(u.id) && u.id !== demo.user.id);
  const before = await count('messages');

  const res = await api.call('POST', `/agent/proposals/${run.body.id}/approve`, {
    token: demo.token, body: { picks: [{ role: role.role, userId: stranger.id, message: 'spam' }] },
  });
  assert.equal(res.status, 400);
  assert.equal(await count('messages'), before);
  // The failed approve rolled back, so the proposal is still pending and can be approved properly.
  const still = await api.call('GET', `/agent/proposals/${run.body.id}`, { token: demo.token });
  assert.equal(still.body.status, 'pending');
});

test('another user cannot read, approve or reject my proposal', async () => {
  const run = await api.call('POST', '/agent/run', { token: demo.token, body: { goal: GOAL } });
  const other = await api.login('riya@squadup.app');
  const role = run.body.result.roles[0];
  const body = { picks: [{ role: role.role, userId: role.pick.user.id, message: 'hello' }] };
  assert.equal((await api.call('GET', `/agent/proposals/${run.body.id}`, { token: other.token })).status, 404);
  assert.equal((await api.call('POST', `/agent/proposals/${run.body.id}/approve`, { token: other.token, body })).status, 409);
  assert.equal((await api.call('POST', `/agent/proposals/${run.body.id}/reject`, { token: other.token })).status, 409);
});

test('a rejected proposal can never be approved', async () => {
  const run = await api.call('POST', '/agent/run', { token: demo.token, body: { goal: GOAL } });
  const role = run.body.result.roles[0];
  assert.equal((await api.call('POST', `/agent/proposals/${run.body.id}/reject`, { token: demo.token })).status, 200);
  const res = await api.call('POST', `/agent/proposals/${run.body.id}/approve`, {
    token: demo.token, body: { picks: [{ role: role.role, userId: role.pick.user.id, message: 'hello' }] },
  });
  assert.equal(res.status, 409);
});

test('the invitee is notified, can accept, and the owner hears back', async () => {
  const run = await api.call('POST', '/agent/run', { token: demo.token, body: { goal: 'Need a designer for a healthtech app' } });
  const role = run.body.result.roles[0];
  const invitee = role.pick.user;
  const approved = await api.call('POST', `/agent/proposals/${run.body.id}/approve`, {
    token: demo.token, body: { picks: [{ role: role.role, userId: invitee.id, message: role.pick.draft }] },
  });
  const email = `${invitee.name.split(' ')[0].toLowerCase()}@squadup.app`;
  const them = await api.login(email);

  const notes = await api.call('GET', '/notifications', { token: them.token });
  assert.ok(notes.body.items.some((n) => n.type === 'team_invite' && n.data.teamId === approved.body.teamId));
  const inbox = await api.call('GET', '/messages', { token: them.token });
  assert.ok(inbox.body.items.some((m) => m.body === role.pick.draft));

  const accept = await api.call('POST', `/teams/${approved.body.teamId}/invite/respond`, { token: them.token, body: { accept: true } });
  assert.equal(accept.status, 204);
  const project = await api.call('GET', `/projects/${approved.body.projectId}`, { token: demo.token });
  assert.ok(project.body.members.some((m) => m.userId === invitee.id && m.status === 'active'));
  assert.ok(project.body.roles.find((r) => r.role === role.role).filled);
  const mine = await api.call('GET', '/notifications', { token: demo.token });
  assert.ok(mine.body.items.some((n) => n.type === 'invite_accepted'));
});

test('push goes to registered devices only after approval', async () => {
  const run = await api.call('POST', '/agent/run', { token: demo.token, body: { goal: 'Need a mobile developer for an edtech app' } });
  const role = run.body.result.roles[0];
  const them = await api.login(`${role.pick.user.name.split(' ')[0].toLowerCase()}@squadup.app`);
  await api.call('POST', '/me/device-token', { token: them.token, body: { token: 'ExponentPushToken[test-device]' } });
  pushed.length = 0;
  await api.call('POST', `/agent/proposals/${run.body.id}/approve`, {
    token: demo.token, body: { picks: [{ role: role.role, userId: role.pick.user.id, message: role.pick.draft }] },
  });
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].to, 'ExponentPushToken[test-device]');
  assert.equal(pushed[0].data.type, 'team_invite');
});

test('redraft changes the tone without sending, and rescore re-ranks without an LLM', async () => {
  const run = await api.call('POST', '/agent/run', { token: demo.token, body: { goal: GOAL } });
  const role = run.body.result.roles[0];
  const before = await count('messages');
  const redraft = await api.call('POST', `/agent/proposals/${run.body.id}/redraft`, {
    token: demo.token, body: { role: role.role, userId: role.pick.user.id, tone: 'formal' },
  });
  assert.equal(redraft.status, 200);
  assert.match(redraft.body.message, /^Hello /);
  assert.equal(await count('messages'), before);

  const rescore = await api.call('POST', `/agent/proposals/${run.body.id}/rescore`, {
    token: demo.token, body: { weights: { skill: 0, availability: 0, interest: 0, experience: 1 } },
  });
  const ranking = rescore.body.roles[0].ranking;
  assert.deepEqual(ranking.map((r) => r.score), [...ranking.map((r) => r.score)].sort((a, b) => b - a));
});

test('approve takes one person per role', async () => {
  const run = await api.call('POST', '/agent/run', { token: demo.token, body: { goal: GOAL } });
  const role = run.body.result.roles[0];
  const picks = [role.pick, role.alternates[0]].map((m) => ({ role: role.role, userId: m.user.id, message: 'hi there' }));
  const res = await api.call('POST', `/agent/proposals/${run.body.id}/approve`, { token: demo.token, body: { picks } });
  assert.equal(res.status, 400);
});

test('re-weighting the stored breakdown with the default weights reproduces the stored score', async () => {
  const run = await api.call('POST', '/agent/run', { token: demo.token, body: { goal: GOAL } });
  const rescored = await api.call('POST', `/agent/proposals/${run.body.id}/rescore`, { token: demo.token, body: { weights: run.body.result.weights } });
  for (const [i, role] of run.body.result.roles.entries()) {
    const stored = new Map([role.pick, ...role.alternates].map((m) => [m.user.id, m.score]));
    for (const row of rescored.body.roles[i].ranking) assert.equal(row.score, stored.get(row.userId));
  }
});
