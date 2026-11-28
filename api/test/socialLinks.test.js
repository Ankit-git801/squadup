import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApi } from './helpers.js';
import { isValidGitHubProfileUrl, isValidLinkedInProfileUrl } from '../src/lib/socialUrls.js';

let api;

before(async () => {
  api = await startTestApi();
});
after(() => api.stop());

test('URL validators accept valid HTTPS profile URLs and reject invalid ones', () => {
  assert.equal(isValidGitHubProfileUrl(''), true);
  assert.equal(isValidGitHubProfileUrl('https://github.com/octocat'), true);
  assert.equal(isValidGitHubProfileUrl('https://www.github.com/octo-cat/'), true);
  assert.equal(isValidGitHubProfileUrl('http://github.com/octocat'), false);
  assert.equal(isValidGitHubProfileUrl('https://gitlab.com/octocat'), false);
  assert.equal(isValidGitHubProfileUrl('https://github.com/'), false);
  assert.equal(isValidGitHubProfileUrl('https://github.com/octocat/repo'), false);
  assert.equal(isValidGitHubProfileUrl('not-a-url'), false);

  assert.equal(isValidLinkedInProfileUrl(''), true);
  assert.equal(isValidLinkedInProfileUrl('https://www.linkedin.com/in/ada-lovelace/'), true);
  assert.equal(isValidLinkedInProfileUrl('https://linkedin.com/in/ada_lovelace'), true);
  assert.equal(isValidLinkedInProfileUrl('http://www.linkedin.com/in/ada-lovelace/'), false);
  assert.equal(isValidLinkedInProfileUrl('https://example.com/in/ada-lovelace/'), false);
  assert.equal(isValidLinkedInProfileUrl('https://www.linkedin.com/company/squadup'), false);
  assert.equal(isValidLinkedInProfileUrl('not-a-url'), false);
});

test('registration works with both URLs, only GitHub, only LinkedIn, or neither', async () => {
  const both = await api.call('POST', '/auth/register', {
    body: {
      name: 'Both Links',
      email: 'both.links@example.com',
      password: 'longenough',
      githubUrl: 'https://github.com/bothuser',
      linkedinUrl: 'https://www.linkedin.com/in/both-user/',
    },
  });
  assert.equal(both.status, 201);
  assert.equal(both.body.user.githubUrl, 'https://github.com/bothuser');
  assert.equal(both.body.user.linkedinUrl, 'https://www.linkedin.com/in/both-user/');

  const onlyGh = await api.call('POST', '/auth/register', {
    body: {
      name: 'Only GitHub',
      email: 'only.gh@example.com',
      password: 'longenough',
      githubUrl: 'https://github.com/onlygh',
    },
  });
  assert.equal(onlyGh.status, 201);
  assert.equal(onlyGh.body.user.githubUrl, 'https://github.com/onlygh');
  assert.equal(onlyGh.body.user.linkedinUrl, '');

  const onlyLi = await api.call('POST', '/auth/register', {
    body: {
      name: 'Only LinkedIn',
      email: 'only.li@example.com',
      password: 'longenough',
      linkedinUrl: 'https://www.linkedin.com/in/only-li/',
    },
  });
  assert.equal(onlyLi.status, 201);
  assert.equal(onlyLi.body.user.githubUrl, '');
  assert.equal(onlyLi.body.user.linkedinUrl, 'https://www.linkedin.com/in/only-li/');

  const neither = await api.call('POST', '/auth/register', {
    body: {
      name: 'Neither Link',
      email: 'neither.link@example.com',
      password: 'longenough',
    },
  });
  assert.equal(neither.status, 201);
  assert.equal(neither.body.user.githubUrl, '');
  assert.equal(neither.body.user.linkedinUrl, '');
});

test('registration rejects invalid GitHub and LinkedIn URLs', async () => {
  const badGh = await api.call('POST', '/auth/register', {
    body: {
      name: 'Bad GitHub',
      email: 'bad.gh@example.com',
      password: 'longenough',
      githubUrl: 'https://gitlab.com/baduser',
    },
  });
  assert.equal(badGh.status, 400);
  assert.equal(badGh.body.error.details[0].field, 'githubUrl');

  const badLi = await api.call('POST', '/auth/register', {
    body: {
      name: 'Bad LinkedIn',
      email: 'bad.li@example.com',
      password: 'longenough',
      linkedinUrl: 'http://www.linkedin.com/in/bad-user/',
    },
  });
  assert.equal(badLi.status, 400);
  assert.equal(badLi.body.error.details[0].field, 'linkedinUrl');
});

test('editing profile updates or clears social links and validates inputs', async () => {
  const reg = await api.call('POST', '/auth/register', {
    body: { name: 'Editor User', email: 'editor.user@example.com', password: 'longenough' },
  });
  const token = reg.body.token;

  const updated = await api.call('PUT', '/me', {
    token,
    body: {
      githubUrl: 'https://github.com/edited-dev',
      linkedinUrl: 'https://www.linkedin.com/in/edited-dev/',
      skills: [{ name: 'React', level: 4 }],
    },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.githubUrl, 'https://github.com/edited-dev');
  assert.equal(updated.body.linkedinUrl, 'https://www.linkedin.com/in/edited-dev/');

  const fetched = await api.call('GET', '/me', { token });
  assert.equal(fetched.status, 200);
  assert.equal(fetched.body.githubUrl, 'https://github.com/edited-dev');
  assert.equal(fetched.body.linkedinUrl, 'https://www.linkedin.com/in/edited-dev/');

  const badUpdate = await api.call('PUT', '/me', {
    token,
    body: { githubUrl: 'not-a-valid-url' },
  });
  assert.equal(badUpdate.status, 400);

  const cleared = await api.call('PUT', '/me', {
    token,
    body: { githubUrl: '', linkedinUrl: '' },
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.githubUrl, '');
  assert.equal(cleared.body.linkedinUrl, '');
});

test('existing seeded users without social links can still log in and AI concierge exposes candidate links without fabricating skills', async () => {
  const demo = await api.login();
  assert.equal(demo.user.githubUrl, '');
  assert.equal(demo.user.linkedinUrl, '');

  const riya = await api.login('riya@squadup.app');
  await api.call('PUT', '/me', {
    token: riya.token,
    body: {
      githubUrl: 'https://github.com/riya-dev',
      linkedinUrl: 'https://www.linkedin.com/in/riya-dev/',
      skills: [{ name: 'React', level: 5 }],
      interests: ['fintech'],
      experienceLevel: 5,
    },
  });

  const run = await api.call('POST', '/agent/run', {
    token: demo.token,
    body: { goal: 'Build my team for a fintech hack (need React)' },
  });
  assert.equal(run.status, 201);
  const role = run.body.result.roles[0];
  const candidates = [role.pick, ...role.alternates].filter(Boolean);
  const matchedRiya = candidates.find((c) => c.user.id === riya.user.id);
  assert.ok(matchedRiya, 'Riya is in the matched candidates');
  assert.equal(matchedRiya.user.githubUrl, 'https://github.com/riya-dev');
  assert.equal(matchedRiya.user.linkedinUrl, 'https://www.linkedin.com/in/riya-dev/');

  // A user with social links but no matching skills must NOT be claimed to have skills from their URLs.
  const noSkills = await api.call('POST', '/auth/register', {
    body: {
      name: 'No Skills Linked',
      email: 'noskills.linked@example.com',
      password: 'longenough',
      githubUrl: 'https://github.com/react-master',
      linkedinUrl: 'https://www.linkedin.com/in/react-master/',
    },
  });
  assert.equal(noSkills.status, 201);
  assert.deepEqual(noSkills.body.user.skills, []);
});
