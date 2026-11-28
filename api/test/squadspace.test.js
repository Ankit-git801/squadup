import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io as ioClient } from 'socket.io-client';
import { startTestApi } from './helpers.js';

let api;

async function registerUser(name, email) {
  const res = await api.call('POST', '/auth/register', {
    body: { name, email, password: 'password123' },
  });
  assert.equal(res.status, 201);
  return res.body;
}

function connectSocket(token) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(api.base, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (err) => {
      socket.close();
      reject(err);
    });
  });
}

function waitForEvent(socket, event, predicate = () => true, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for ${event}`));
    }, timeoutMs);
    function handler(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }
    socket.on(event, handler);
  });
}

before(async () => {
  api = await startTestApi();
});

after(() => api.stop());

test('project creation automatically creates workspace and 4 default channels', async () => {
  const leader = await registerUser('Leader One', 'leader1@squadup.app');
  const created = await api.call('POST', '/projects', {
    token: leader.token,
    body: {
      title: 'FinTech AI Hackathon',
      domain: 'fintech',
      description: 'Smart wallet for students',
      teamSize: 4,
      roles: [{ role: 'Backend developer', skills: ['Node.js'] }],
    },
  });
  assert.equal(created.status, 201);
  assert.ok(created.body.workspaceId);

  const ws = await api.call('GET', `/workspaces/${created.body.workspaceId}`, { token: leader.token });
  assert.equal(ws.status, 200);
  assert.equal(ws.body.isLeader, true);
  assert.deepEqual(
    ws.body.channels.map((c) => c.name),
    ['general', 'announcements', 'development', 'resources'],
  );
});

test('multi-project isolation, independent roles, channel uniqueness, and message features', async () => {
  const studentA = await registerUser('Student A', 'studenta@squadup.app');
  const studentB = await registerUser('Student B', 'studentb@squadup.app');
  const studentE = await registerUser('Student E', 'studente@squadup.app');
  const studentG = await registerUser('Student G', 'studentg@squadup.app');

  // Project 1: FinTech (Leader: A, Member: B)
  const fintechProj = (await api.call('POST', '/projects', {
    token: studentA.token,
    body: { title: 'FinTech AI Hackathon', domain: 'fintech', teamSize: 4, roles: [] },
  })).body;
  await api.call('POST', '/teams/join', { token: studentB.token, body: { code: fintechProj.joinCode } });

  // Project 2: Healthcare (Leader: E, Member: A)
  const healthProj = (await api.call('POST', '/projects', {
    token: studentE.token,
    body: { title: 'AI Healthcare Assistant', domain: 'healthtech', teamSize: 4, roles: [] },
  })).body;
  await api.call('POST', '/teams/join', { token: studentA.token, body: { code: healthProj.joinCode } });

  // Project 3: Campus (Leader: G, Member: B)
  const campusProj = (await api.call('POST', '/projects', {
    token: studentG.token,
    body: { title: 'Smart Campus Management', domain: 'edtech', teamSize: 4, roles: [] },
  })).body;
  await api.call('POST', '/teams/join', { token: studentB.token, body: { code: campusProj.joinCode } });

  // Verify each student sees only their own workspaces
  const aSpaces = (await api.call('GET', '/workspaces', { token: studentA.token })).body.items;
  assert.deepEqual(aSpaces.map((w) => w.id).sort(), [fintechProj.workspaceId, healthProj.workspaceId].sort());
  assert.equal(aSpaces.find((w) => w.id === fintechProj.workspaceId).isLeader, true);
  assert.equal(aSpaces.find((w) => w.id === healthProj.workspaceId).isLeader, false);

  const bSpaces = (await api.call('GET', '/workspaces', { token: studentB.token })).body.items;
  assert.deepEqual(bSpaces.map((w) => w.id).sort(), [fintechProj.workspaceId, campusProj.workspaceId].sort());

  // Cross-workspace authorization enforcement
  assert.equal((await api.call('GET', `/workspaces/${campusProj.workspaceId}`, { token: studentA.token })).status, 403);
  assert.equal((await api.call('GET', `/workspaces/${fintechProj.workspaceId}`, { token: studentE.token })).status, 403);

  // Per-workspace channel uniqueness + leader-only management
  const createFinChannel = await api.call('POST', `/workspaces/${fintechProj.workspaceId}/channels`, {
    token: studentA.token,
    body: { name: 'frontend', description: 'React UI work' },
  });
  assert.equal(createFinChannel.status, 201);
  assert.equal(createFinChannel.body.name, 'frontend');

  // Duplicate in same workspace -> 409
  const dupFinChannel = await api.call('POST', `/workspaces/${fintechProj.workspaceId}/channels`, {
    token: studentA.token,
    body: { name: 'frontend' },
  });
  assert.equal(dupFinChannel.status, 409);

  // Same channel name in Healthcare workspace by Leader E -> 201
  const createHealthChannel = await api.call('POST', `/workspaces/${healthProj.workspaceId}/channels`, {
    token: studentE.token,
    body: { name: 'frontend', description: 'Healthcare UI' },
  });
  assert.equal(createHealthChannel.status, 201);

  // Student A is an ordinary Member in Healthcare -> cannot create channels or post in #announcements
  const memberCreateAttempt = await api.call('POST', `/workspaces/${healthProj.workspaceId}/channels`, {
    token: studentA.token,
    body: { name: 'secret-ch' },
  });
  assert.equal(memberCreateAttempt.status, 403);

  const healthWs = (await api.call('GET', `/workspaces/${healthProj.workspaceId}`, { token: studentA.token })).body;
  const healthAnnouncements = healthWs.channels.find((c) => c.name === 'announcements');
  const memberAnnounceAttempt = await api.call(
    'POST',
    `/workspaces/${healthProj.workspaceId}/channels/${healthAnnouncements.id}/messages`,
    { token: studentA.token, body: { body: 'Unauthorized announcement' } },
  );
  assert.equal(memberAnnounceAttempt.status, 403);

  // Leader A can post in FinTech #announcements
  const fintechWs = (await api.call('GET', `/workspaces/${fintechProj.workspaceId}`, { token: studentA.token })).body;
  const finAnnouncements = fintechWs.channels.find((c) => c.name === 'announcements');
  const leaderAnnounce = await api.call(
    'POST',
    `/workspaces/${fintechProj.workspaceId}/channels/${finAnnouncements.id}/messages`,
    { token: studentA.token, body: { body: 'Kickoff at 6 PM!' } },
  );
  assert.equal(leaderAnnounce.status, 201);

  // Messages in FinTech #general: mentions, link attachment, reply, edit, delete, unread counts
  const finGeneral = fintechWs.channels.find((c) => c.name === 'general');
  const msg1 = await api.call(
    'POST',
    `/workspaces/${fintechProj.workspaceId}/channels/${finGeneral.id}/messages`,
    {
      token: studentB.token,
      body: {
        body: 'Hey @Student A check the repo link!',
        mentions: [studentA.user.id, studentE.user.id], // outsider studentE must be stripped!
        attachments: [{ type: 'link', title: 'Repo', url: 'https://github.com/squadup/fintech' }],
      },
    },
  );
  assert.equal(msg1.status, 201);
  assert.equal(msg1.body.senderId, studentB.user.id);
  assert.deepEqual(msg1.body.mentions, [studentA.user.id]);

  // Student A sees unread count = 1 on FinTech #general before reading
  const aSpacesUnread = (await api.call('GET', '/workspaces', { token: studentA.token })).body.items;
  assert.equal(aSpacesUnread.find((w) => w.id === fintechProj.workspaceId).unreadCount, 1);

  // Healthcare messages must remain empty & isolated from FinTech
  const healthGeneral = healthWs.channels.find((c) => c.name === 'general');
  const healthMsgs = (await api.call(
    'GET',
    `/workspaces/${healthProj.workspaceId}/channels/${healthGeneral.id}/messages`,
    { token: studentA.token },
  )).body.items;
  assert.equal(healthMsgs.length, 0);

  // Cross-workspace replyToId must be rejected
  const crossReply = await api.call(
    'POST',
    `/workspaces/${healthProj.workspaceId}/channels/${healthGeneral.id}/messages`,
    { token: studentA.token, body: { body: 'Leak attempt', replyToId: msg1.body.id } },
  );
  assert.equal(crossReply.status, 400);

  // Same-channel reply + edit + delete permissions
  const reply = await api.call(
    'POST',
    `/workspaces/${fintechProj.workspaceId}/channels/${finGeneral.id}/messages`,
    { token: studentA.token, body: { body: 'Looks great!', replyToId: msg1.body.id } },
  );
  assert.equal(reply.status, 201);
  assert.equal(reply.body.replyTo.id, msg1.body.id);

  // Student A cannot edit Student B's message
  const badEdit = await api.call(
    'PATCH',
    `/workspaces/${fintechProj.workspaceId}/channels/${finGeneral.id}/messages/${msg1.body.id}`,
    { token: studentA.token, body: { body: 'Hijacked' } },
  );
  assert.equal(badEdit.status, 403);

  // Student B edits own message
  const goodEdit = await api.call(
    'PATCH',
    `/workspaces/${fintechProj.workspaceId}/channels/${finGeneral.id}/messages/${msg1.body.id}`,
    { token: studentB.token, body: { body: 'Updated link message' } },
  );
  assert.equal(goodEdit.status, 200);
  assert.ok(goodEdit.body.editedAt);

  // Student B deletes own message
  const del = await api.call(
    'DELETE',
    `/workspaces/${fintechProj.workspaceId}/channels/${finGeneral.id}/messages/${msg1.body.id}`,
    { token: studentB.token },
  );
  assert.equal(del.status, 204);

  // Leader A can rename and delete custom channel #frontend, but cannot delete #general
  const renamed = await api.call(
    'PATCH',
    `/workspaces/${fintechProj.workspaceId}/channels/${createFinChannel.body.id}`,
    { token: studentA.token, body: { name: 'web-ui' } },
  );
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.name, 'web-ui');

  assert.equal(
    (await api.call('DELETE', `/workspaces/${fintechProj.workspaceId}/channels/${finGeneral.id}`, { token: studentA.token })).status,
    400,
  );
  assert.equal(
    (await api.call('DELETE', `/workspaces/${fintechProj.workspaceId}/channels/${createFinChannel.body.id}`, { token: studentA.token })).status,
    204,
  );
});

test('Socket.IO enforces authentication, room isolation, presence, typing, and immediate revocation', async () => {
  const lead = await registerUser('Realtime Lead', 'rtlead@squadup.app');
  const member = await registerUser('Realtime Member', 'rtmember@squadup.app');
  const outsider = await registerUser('Outsider', 'rtoutsider@squadup.app');

  const proj = (await api.call('POST', '/projects', {
    token: lead.token,
    body: { title: 'Realtime Squad', domain: 'ai', teamSize: 3, roles: [] },
  })).body;
  await api.call('POST', '/teams/join', { token: member.token, body: { code: proj.joinCode } });

  // Unauthenticated socket rejected
  await assert.rejects(() => connectSocket('invalid-jwt'));

  const leadSocket = await connectSocket(lead.token);
  const memberSocket = await connectSocket(member.token);
  const outsiderSocket = await connectSocket(outsider.token);

  try {
    // Outsider cannot join private workspace room
    const joinAck = await new Promise((resolve) => {
      outsiderSocket.emit('workspace:join', { workspaceId: proj.workspaceId }, resolve);
    });
    assert.equal(joinAck.ok, false);

    // Presence shows lead + member online
    const wsDetail = (await api.call('GET', `/workspaces/${proj.workspaceId}`, { token: lead.token })).body;
    assert.ok(wsDetail.onlineUserIds.includes(lead.user.id));
    assert.ok(wsDetail.onlineUserIds.includes(member.user.id));
    assert.ok(!wsDetail.onlineUserIds.includes(outsider.user.id));

    const general = wsDetail.channels.find((c) => c.name === 'general');

    // Typing indicator reaches teammate, never outsider
    let outsiderGotEvent = false;
    outsiderSocket.on('channel:typing', () => { outsiderGotEvent = true; });
    outsiderSocket.on('channel:message', () => { outsiderGotEvent = true; });

    const typingPromise = waitForEvent(
      memberSocket,
      'channel:typing',
      (p) => p.channelId === general.id && p.userId === lead.user.id && p.isTyping === true,
    );
    leadSocket.emit('typing:start', { workspaceId: proj.workspaceId, channelId: general.id });
    const typingPayload = await typingPromise;
    assert.equal(typingPayload.name, 'Realtime Lead');

    // Live message broadcast reaches teammate, never outsider
    const msgPromise = waitForEvent(
      memberSocket,
      'channel:message',
      (p) => p.workspaceId === proj.workspaceId && p.channelId === general.id,
    );
    const sent = await api.call(
      'POST',
      `/workspaces/${proj.workspaceId}/channels/${general.id}/messages`,
      { token: lead.token, body: { body: 'Hello live workspace!' } },
    );
    assert.equal(sent.status, 201);
    const liveMsg = await msgPromise;
    assert.equal(liveMsg.message.body, 'Hello live workspace!');
    assert.equal(outsiderGotEvent, false);

    // Removing member immediately revokes both Socket.IO access and REST access
    const revokedPromise = waitForEvent(
      memberSocket,
      'workspace:revoked',
      (p) => p.workspaceId === proj.workspaceId,
    );
    const removed = await api.call('DELETE', `/teams/${proj.teamId}/members/${member.user.id}`, { token: lead.token });
    assert.equal(removed.status, 204);
    await revokedPromise;

    assert.equal((await api.call('GET', `/workspaces/${proj.workspaceId}`, { token: member.token })).status, 403);
    assert.equal(
      (await api.call(
        'POST',
        `/workspaces/${proj.workspaceId}/channels/${general.id}/messages`,
        { token: member.token, body: { body: 'Should be blocked' } },
      )).status,
      403,
    );
  } finally {
    leadSocket.close();
    memberSocket.close();
    outsiderSocket.close();
  }
});

test('emoji reactions, message search, and file attachment previews work with workspace isolation', async () => {
  const lead = await registerUser('React Lead', 'reactlead@squadup.app');
  const teammate = await registerUser('React Member', 'reactmem@squadup.app');
  const outsider = await registerUser('React Outsider', 'reactout@squadup.app');

  const proj = (await api.call('POST', '/projects', {
    token: lead.token,
    body: { title: 'Reaction Lab', domain: 'ai', teamSize: 3, roles: [] },
  })).body;
  await api.call('POST', '/teams/join', { token: teammate.token, body: { code: proj.joinCode } });

  const ws = (await api.call('GET', `/workspaces/${proj.workspaceId}`, { token: lead.token })).body;
  const general = ws.channels.find((c) => c.name === 'general');

  const leadSocket = await connectSocket(lead.token);
  const mateSocket = await connectSocket(teammate.token);
  try {
    const fileMsg = await api.call(
      'POST',
      `/workspaces/${proj.workspaceId}/channels/${general.id}/messages`,
      {
        token: lead.token,
        body: {
          body: 'Uploaded architecture notes',
          attachments: [{ type: 'file', filename: 'notes.md', mimeType: 'text/markdown', size: 22, preview: '# Notes\nUse PostgreSQL' }],
        },
      },
    );
    assert.equal(fileMsg.status, 201);
    assert.equal(fileMsg.body.attachments[0].type, 'file');
    assert.equal(fileMsg.body.attachments[0].filename, 'notes.md');

    await api.call(
      'POST',
      `/workspaces/${proj.workspaceId}/channels/${general.id}/messages`,
      { token: teammate.token, body: { body: 'Unrelated coffee break chat' } },
    );

    // Search filters messages inside this channel only
    const searchRes = await api.call(
      'GET',
      `/workspaces/${proj.workspaceId}/channels/${general.id}/messages?q=architecture`,
      { token: teammate.token },
    );
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.body.items.length, 1);
    assert.equal(searchRes.body.items[0].id, fileMsg.body.id);

    // Emoji reaction toggles and broadcasts over Socket.IO
    const reactEvent = waitForEvent(
      leadSocket,
      'channel:reaction',
      (p) => p.messageId === fileMsg.body.id && p.reactions['🚀']?.includes(teammate.user.id),
    );
    const reacted = await api.call(
      'POST',
      `/workspaces/${proj.workspaceId}/channels/${general.id}/messages/${fileMsg.body.id}/reactions`,
      { token: teammate.token, body: { emoji: '🚀' } },
    );
    assert.equal(reacted.status, 200);
    assert.deepEqual(reacted.body.reactions['🚀'], [teammate.user.id]);
    await reactEvent;

    // Toggling same emoji removes reaction
    const unreacted = await api.call(
      'POST',
      `/workspaces/${proj.workspaceId}/channels/${general.id}/messages/${fileMsg.body.id}/reactions`,
      { token: teammate.token, body: { emoji: '🚀' } },
    );
    assert.equal(unreacted.status, 200);
    assert.equal(unreacted.body.reactions['🚀'], undefined);

    // Outsider cannot react or search
    assert.equal(
      (await api.call(
        'POST',
        `/workspaces/${proj.workspaceId}/channels/${general.id}/messages/${fileMsg.body.id}/reactions`,
        { token: outsider.token, body: { emoji: '👍' } },
      )).status,
      403,
    );
    assert.equal(
      (await api.call(
        'GET',
        `/workspaces/${proj.workspaceId}/channels/${general.id}/messages?q=architecture`,
        { token: outsider.token },
      )).status,
      403,
    );
  } finally {
    leadSocket.close();
    mateSocket.close();
  }
});
