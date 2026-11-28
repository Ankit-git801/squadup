import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApi } from './helpers.js';

let api;
let owner;

before(async () => {
  api = await startTestApi();
  owner = await api.login();
});
after(() => api.stop());

async function createProject() {
  const res = await api.call('POST', '/projects', {
    token: owner.token,
    body: { title: 'Doomed project', domain: 'fintech', description: 'x', teamSize: 3, roles: [{ role: 'Designer', skills: ['Figma'] }] },
  });
  assert.equal(res.status, 201);
  return res.body;
}

test('deleting a project needs a valid token', async () => {
  const project = await createProject();
  assert.equal((await api.call('DELETE', `/projects/${project.id}`)).status, 401);
});

test('only the owner can delete a project', async () => {
  const project = await createProject();
  const riya = await api.login('riya@squadup.app');
  // Even a team member who is not the owner cannot delete it.
  await api.call('POST', '/teams/join', { token: riya.token, body: { code: project.joinCode } });
  const res = await api.call('DELETE', `/projects/${project.id}`, { token: riya.token });
  assert.equal(res.status, 403);
  assert.equal((await api.call('GET', `/projects/${project.id}`, { token: owner.token })).status, 200);
});

test('the owner can delete a project, and its team goes with it', async () => {
  const project = await createProject();
  const riya = await api.login('riya@squadup.app');
  await api.call('POST', '/teams/join', { token: riya.token, body: { code: project.joinCode } });

  const res = await api.call('DELETE', `/projects/${project.id}`, { token: owner.token });
  assert.equal(res.status, 204);
  assert.equal((await api.call('GET', `/projects/${project.id}`, { token: owner.token })).status, 404);
  // The join code no longer works because the team was removed too.
  assert.equal((await api.call('POST', '/teams/join', { token: riya.token, body: { code: project.joinCode } })).status, 404);
});

test('deleting a missing project is a 404, and a bad id is a 400', async () => {
  assert.equal((await api.call('DELETE', '/projects/00000000-0000-4000-8000-000000000000', { token: owner.token })).status, 404);
  assert.equal((await api.call('DELETE', '/projects/not-a-uuid', { token: owner.token })).status, 400);
});
