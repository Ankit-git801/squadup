// Starts the real Express app on a random port against an in-memory database, seeded with demo data.
import { createApp } from '../src/app.js';
import { seed, DEMO_EMAIL, DEMO_PASSWORD } from '../src/db/seed.js';
import { closeDb } from '../src/db/index.js';
import { attachSocket, closeSocket } from '../src/realtime/socket.js';

export async function startTestApi() {
  await seed();
  const server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  attachSocket(server);
  const base = `http://127.0.0.1:${server.address().port}`;

  const call = async (method, path, { token, body } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  const login = async (email = DEMO_EMAIL) => {
    const res = await call('POST', '/auth/login', { body: { email, password: DEMO_PASSWORD } });
    return { token: res.body.token, user: res.body.user };
  };

  const stop = async () => {
    closeSocket();
    await new Promise((resolve) => server.close(resolve));
    await closeDb();
  };

  return { base, call, login, stop };
}
