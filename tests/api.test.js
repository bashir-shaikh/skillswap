'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');

let server;
let base;

test.before(async () => {
  const app = await createApp({ dbPath: ':memory:', env: 'test', seedDemo: true });
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => { server.close(); });

async function req(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

test('health endpoint responds', async () => {
  const { status, data } = await req('/api/health');
  assert.equal(status, 200);
  assert.equal(data.ok, true);
});

test('demo data is seeded and explore/search works', async () => {
  const { data } = await req('/api/users?skill=python');
  assert.ok(data.users.length >= 2);
  assert.ok(data.users.every((u) =>
    [...u.teach, ...u.learn].some((s) => s.skill.includes('python'))));
});

test('full swap journey: register, match, connect, message, session, review, progress', async () => {
  // Register a user who teaches Python and wants Graphic Design.
  const reg = await req('/api/auth/register', { method: 'POST', body: {
    name: 'Test User', email: 'test@example.com', password: 'secret123',
    location: 'Mumbai', teach: ['Python'], learn: ['Graphic Design'],
  } });
  assert.equal(reg.status, 201);
  const token = reg.data.token;

  // Priya (teaches Graphic Design, wants Python) should be a mutual match.
  const matches = await req('/api/matches', { token });
  const priya = matches.data.matches.find((m) => m.name === 'Priya Nair');
  assert.ok(priya, 'Priya should appear in matches');
  assert.equal(matches.data.matches[0].name, 'Priya Nair', 'mutual match ranks first');
  assert.equal(priya.email, undefined, 'other users\' emails are never exposed');
  assert.equal(priya.match.isMutual, true);
  // 40 (teaches Graphic Design) + 20 (Python is 1 of her 2 wishlist skills)
  // + 10 mutual bonus + 5 same city + 5 rating = 80.
  assert.equal(priya.match.score, 80);
  assert.ok(priya.match.reasons.length > 0);

  // Messaging before connecting is forbidden.
  const blocked = await req('/api/messages', { method: 'POST', token,
    body: { toUserId: priya.id, body: 'hello?' } });
  assert.equal(blocked.status, 403);

  // Send a connection request; duplicates are rejected.
  const conn = await req('/api/connections', { method: 'POST', token,
    body: { toUserId: priya.id, message: 'Swap Python for design?' } });
  assert.equal(conn.status, 201);
  const dup = await req('/api/connections', { method: 'POST', token, body: { toUserId: priya.id } });
  assert.equal(dup.status, 409);

  // Priya logs in (demo password) and accepts.
  const priyaLogin = await req('/api/auth/login', { method: 'POST',
    body: { email: 'priya@demo.skillswap.app', password: 'demo1234' } });
  assert.equal(priyaLogin.status, 200);
  const accept = await req(`/api/connections/${conn.data.connection.id}`,
    { method: 'PATCH', token: priyaLogin.data.token, body: { status: 'accepted' } });
  assert.equal(accept.data.connection.status, 'accepted');

  // Now messaging works both ways.
  const sent = await req('/api/messages', { method: 'POST', token,
    body: { toUserId: priya.id, body: 'Great, let us start Saturday!' } });
  assert.equal(sent.status, 201);
  const thread = await req(`/api/messages/${priya.id}`, { token });
  assert.equal(thread.data.messages.length, 1);

  // Schedule + complete a session.
  const session = await req('/api/sessions', { method: 'POST', token, body: {
    withUserId: priya.id, skill: 'Graphic Design', title: 'Design basics',
    startsAt: new Date(Date.now() + 86400000).toISOString(), durationMinutes: 60,
  } });
  assert.equal(session.status, 201);
  // Reviews are locked until a session is actually completed.
  const earlyReview = await req('/api/reviews', { method: 'POST', token,
    body: { toUserId: priya.id, rating: 5, comment: 'Too soon.' } });
  assert.equal(earlyReview.status, 403);

  const done = await req(`/api/sessions/${session.data.session.id}`,
    { method: 'PATCH', token, body: { status: 'completed' } });
  assert.equal(done.data.session.status, 'completed');

  // Review the partner; rating shows on their profile.
  const review = await req('/api/reviews', { method: 'POST', token,
    body: { toUserId: priya.id, rating: 5, skill: 'Graphic Design', comment: 'Excellent teacher.' } });
  assert.equal(review.status, 201);
  const profile = await req(`/api/users/${priya.id}`);
  assert.ok(profile.data.user.rating >= 4.5);

  // Track progress.
  const progress = await req('/api/progress', { method: 'POST', token,
    body: { skill: 'Graphic Design', goal: 'Design a poster', percent: 40 } });
  assert.equal(progress.data.progress.percent, 40);
});

test('auth guards: wrong password and missing token are rejected', async () => {
  const bad = await req('/api/auth/login', { method: 'POST',
    body: { email: 'aarav@demo.skillswap.app', password: 'wrong-password' } });
  assert.equal(bad.status, 401);
  const noToken = await req('/api/matches');
  assert.equal(noToken.status, 401);
});
