'use strict';

/**
 * Production-readiness tests: no demo data in production, email
 * verification + password reset, report/block, data export/deletion,
 * rate limiting, security headers, and the Postgres code path
 * (via pg-mem, an in-memory Postgres-compatible engine).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');

async function start(options) {
  const app = await createApp(options);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (path, { method = 'GET', token, body, headers = {} } = {}) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch { /* HTML pages */ }
    return { status: res.status, data, text, headers: res.headers };
  };
  const close = async () => {
    server.close();
    await app.locals.db.close().catch(() => {});
  };
  return { app, base, req, close };
}

function tokenFromOutbox(app, subjectPart) {
  const mail = [...app.locals.outbox].reverse().find((m) => m.subject.includes(subjectPart));
  assert.ok(mail, `expected an email matching "${subjectPart}" in the outbox`);
  return new URL(mail.actionUrl).searchParams.get('token');
}

test('production mode: no demo seed, demo UI off, security headers, legal pages', async () => {
  const { req, close } = await start({ dbPath: ':memory:', env: 'production' });
  try {
    const health = await req('/api/health');
    assert.equal(health.data.ok, true);
    assert.equal(health.data.demoEnabled, false);

    const config = await req('/api/config');
    assert.equal(config.data.demoEnabled, false);

    const users = await req('/api/users');
    assert.equal(users.data.users.length, 0, 'no demo users are seeded in production');

    const home = await req('/', { headers: { Origin: 'https://evil.example' } });
    assert.match(home.headers.get('content-security-policy') || '', /default-src 'self'/);
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
    assert.match(home.headers.get('strict-transport-security') || '', /max-age=/);
    assert.equal(home.headers.get('access-control-allow-origin'), null,
      'CORS is not opened to arbitrary origins');

    for (const page of ['/privacy', '/terms']) {
      const res = await req(page);
      assert.equal(res.status, 200, `${page} is served`);
      assert.match(res.text, /SkillSwap/);
    }
  } finally {
    await close();
  }
});

test('real-user journey: verify, match, connect, review gating, report, block, export, reset, delete', async () => {
  const { app, req, close } = await start({ dbPath: ':memory:', env: 'production' });
  try {
    // --- register two real users (no demo data involved) ---
    const regA = await req('/api/auth/register', { method: 'POST', body: {
      name: 'Asha Verma', email: 'asha@example.com', password: 'asha-pass-123',
      location: 'Indore', languages: 'Hindi, English', timezone: 'Asia/Kolkata',
      availability: 'Weekday evenings', teach: ['Python'], learn: ['Graphic Design'],
    } });
    assert.equal(regA.status, 201);
    assert.equal(regA.data.user.email, 'asha@example.com', 'owner sees own email');
    assert.equal(regA.data.user.emailVerified, false);
    assert.equal(regA.data.user.timezone, 'Asia/Kolkata');
    const tokenA = regA.data.token;

    // Duplicate registration gets a generic error (no account enumeration).
    const dup = await req('/api/auth/register', { method: 'POST', body: {
      name: 'Copy Cat', email: 'asha@example.com', password: 'whatever-123',
    } });
    assert.equal(dup.status, 400);
    assert.doesNotMatch(dup.data.error, /already exists/i);

    // Validation: short password, bad timezone, too many skills.
    for (const body of [
      { name: 'X Y', email: 'x@example.com', password: 'short' },
      { name: 'X Y', email: 'x@example.com', password: 'long-enough-1', timezone: 'Mars/Olympus' },
      { name: 'X Y', email: 'x@example.com', password: 'long-enough-1',
        teach: Array.from({ length: 13 }, (_, i) => `Skill ${i}`) },
    ]) {
      const res = await req('/api/auth/register', { method: 'POST', body });
      assert.equal(res.status, 400, JSON.stringify(body));
    }

    // --- email verification via the emailed token ---
    const verifyToken = tokenFromOutbox(app, 'Verify your SkillSwap email');
    const badVerify = await req('/api/auth/verify-email', { method: 'POST', body: { token: 'nope' } });
    assert.equal(badVerify.status, 400);
    const verified = await req('/api/auth/verify-email', { method: 'POST', body: { token: verifyToken } });
    assert.equal(verified.status, 200);
    const me = await req('/api/me', { token: tokenA });
    assert.equal(me.data.user.emailVerified, true);
    // Tokens are single-use.
    const reuse = await req('/api/auth/verify-email', { method: 'POST', body: { token: verifyToken } });
    assert.equal(reuse.status, 400);

    const regB = await req('/api/auth/register', { method: 'POST', body: {
      name: 'Ben Carter', email: 'ben@example.com', password: 'ben-pass-123',
      location: 'London', languages: ['English'], timezone: 'Europe/London',
      teach: ['Graphic Design'], learn: ['Python'],
    } });
    assert.equal(regB.status, 201);
    const tokenB = regB.data.token;
    const benId = regB.data.user.id;
    const ashaId = regA.data.user.id;

    // --- mutual match, with no email leakage ---
    const matches = await req('/api/matches', { token: tokenA });
    assert.equal(matches.data.matches.length, 1);
    assert.equal(matches.data.matches[0].id, benId);
    assert.equal(matches.data.matches[0].match.isMutual, true);
    assert.equal(matches.data.matches[0].email, undefined);

    // --- connect, message, session, then (only then) review ---
    const conn = await req('/api/connections', { method: 'POST', token: tokenA,
      body: { toUserId: benId, message: 'Swap Python for design?' } });
    assert.equal(conn.status, 201);
    const accept = await req(`/api/connections/${conn.data.connection.id}`,
      { method: 'PATCH', token: tokenB, body: { status: 'accepted' } });
    assert.equal(accept.data.connection.status, 'accepted');

    const earlyReview = await req('/api/reviews', { method: 'POST', token: tokenA,
      body: { toUserId: benId, rating: 5, comment: 'Before any session' } });
    assert.equal(earlyReview.status, 403, 'review blocked before a completed session');

    const msg = await req('/api/messages', { method: 'POST', token: tokenA,
      body: { toUserId: benId, body: 'Hello Ben!' } });
    assert.equal(msg.status, 201);

    const session = await req('/api/sessions', { method: 'POST', token: tokenA, body: {
      withUserId: benId, skill: 'Graphic Design', title: 'Design basics',
      startsAt: new Date(Date.now() + 86400000).toISOString(),
    } });
    assert.equal(session.status, 201);
    await req(`/api/sessions/${session.data.session.id}`,
      { method: 'PATCH', token: tokenB, body: { status: 'completed' } });

    const review = await req('/api/reviews', { method: 'POST', token: tokenA,
      body: { toUserId: benId, rating: 5, comment: 'Great first session.' } });
    assert.equal(review.status, 201);
    const secondReview = await req('/api/reviews', { method: 'POST', token: tokenA,
      body: { toUserId: benId, rating: 1, comment: 'Double review attempt' } });
    assert.equal(secondReview.status, 403, 'one review per completed session');

    // --- report (once) ---
    const report = await req('/api/reports', { method: 'POST', token: tokenA,
      body: { userId: benId, reason: 'spam', details: 'Testing the report flow.' } });
    assert.equal(report.status, 201);
    const reportAgain = await req('/api/reports', { method: 'POST', token: tokenA,
      body: { userId: benId, reason: 'spam' } });
    assert.equal(reportAgain.status, 409);

    // --- data export contains the user's own data ---
    const exported = await req('/api/me/export', { token: tokenA });
    assert.equal(exported.status, 200);
    assert.equal(exported.data.profile.email, 'asha@example.com');
    assert.equal(exported.data.messages.length, 1);
    assert.equal(exported.data.reviewsGiven.length, 1);
    assert.match(exported.headers.get('content-disposition') || '', /attachment/);

    // --- block hides both ways and stops contact ---
    const block = await req('/api/blocks', { method: 'POST', token: tokenA, body: { userId: benId } });
    assert.equal(block.status, 201);
    const exploreAfterBlock = await req('/api/users', { token: tokenA });
    assert.equal(exploreAfterBlock.data.users.length, 0, 'blocked user hidden from explore');
    const benSeesAsha = await req(`/api/users/${ashaId}`, { token: tokenB });
    assert.equal(benSeesAsha.status, 404, 'blocker profile hidden from blocked user');
    const benMessages = await req('/api/messages', { method: 'POST', token: tokenB,
      body: { toUserId: ashaId, body: 'still there?' } });
    assert.equal(benMessages.status, 403, 'blocked user cannot message');
    const unblock = await req(`/api/blocks/${benId}`, { method: 'DELETE', token: tokenA });
    assert.equal(unblock.status, 200);

    // --- password reset: generic response, single-use token, sessions revoked ---
    const forgotKnown = await req('/api/auth/forgot-password', { method: 'POST',
      body: { email: 'asha@example.com' } });
    const forgotUnknown = await req('/api/auth/forgot-password', { method: 'POST',
      body: { email: 'nobody@example.com' } });
    assert.equal(forgotKnown.data.message, forgotUnknown.data.message,
      'forgot-password does not reveal whether an account exists');
    assert.equal(forgotKnown.data.token, undefined, 'reset token never returned by the API');

    const resetToken = tokenFromOutbox(app, 'Reset your SkillSwap password');
    const reset = await req('/api/auth/reset-password', { method: 'POST',
      body: { token: resetToken, password: 'asha-new-pass-456' } });
    assert.equal(reset.status, 200);
    const oldSession = await req('/api/me', { token: tokenA });
    assert.equal(oldSession.status, 401, 'password reset revokes existing sessions');
    const relogin = await req('/api/auth/login', { method: 'POST',
      body: { email: 'asha@example.com', password: 'asha-new-pass-456' } });
    assert.equal(relogin.status, 200);

    // --- expired auth tokens are rejected ---
    await app.locals.db.query(
      "UPDATE auth_sessions SET expires_at = '2000-01-01T00:00:00.000Z' WHERE user_id = $1",
      [ashaId]
    );
    const expired = await req('/api/me', { token: relogin.data.token });
    assert.equal(expired.status, 401);

    // --- account deletion requires the password and removes the user ---
    const wrongDelete = await req('/api/me', { method: 'DELETE', token: tokenB,
      body: { password: 'not-bens-password' } });
    assert.equal(wrongDelete.status, 401);
    const deleted = await req('/api/me', { method: 'DELETE', token: tokenB,
      body: { password: 'ben-pass-123' } });
    assert.equal(deleted.status, 200);
    const benLogin = await req('/api/auth/login', { method: 'POST',
      body: { email: 'ben@example.com', password: 'ben-pass-123' } });
    assert.equal(benLogin.status, 401, 'deleted account can no longer log in');
  } finally {
    await close();
  }
});

test('auth rate limiting returns 429 after the configured maximum', async () => {
  const { req, close } = await start({
    dbPath: ':memory:', env: 'test', seedDemo: false,
    rateLimits: { auth: { windowMs: 60000, max: 3 } },
  });
  try {
    let last;
    for (let i = 0; i < 4; i += 1) {
      last = await req('/api/auth/login', { method: 'POST',
        body: { email: 'nobody@example.com', password: 'wrong-password' } });
    }
    assert.equal(last.status, 429);
    assert.ok(last.headers.get('retry-after'));
  } finally {
    await close();
  }
});

test('Postgres code path works end-to-end (pg-mem)', async () => {
  const { newDb } = require('pg-mem');
  const mem = newDb();
  const { Pool } = mem.adapters.createPg();
  const pool = new Pool();
  const { req, close } = await start({ pgClient: pool, env: 'production' });
  try {
    const health = await req('/api/health');
    assert.equal(health.data.database, 'postgres');
    assert.equal(health.data.demoEnabled, false);

    const regA = await req('/api/auth/register', { method: 'POST', body: {
      name: 'Pg Asha', email: 'pg-asha@example.com', password: 'asha-pass-123',
      teach: ['Python'], learn: ['Graphic Design'],
    } });
    assert.equal(regA.status, 201, JSON.stringify(regA.data));
    const regB = await req('/api/auth/register', { method: 'POST', body: {
      name: 'Pg Ben', email: 'pg-ben@example.com', password: 'ben-pass-123',
      teach: ['Graphic Design'], learn: ['Python'],
    } });
    assert.equal(regB.status, 201, JSON.stringify(regB.data));

    const matches = await req('/api/matches', { token: regA.data.token });
    assert.equal(matches.data.matches[0].name, 'Pg Ben');
    assert.equal(matches.data.matches[0].match.isMutual, true);

    const conn = await req('/api/connections', { method: 'POST', token: regA.data.token,
      body: { toUserId: regB.data.user.id, message: 'Swap?' } });
    assert.equal(conn.status, 201, JSON.stringify(conn.data));
    const accept = await req(`/api/connections/${conn.data.connection.id}`,
      { method: 'PATCH', token: regB.data.token, body: { status: 'accepted' } });
    assert.equal(accept.data.connection.status, 'accepted');

    const session = await req('/api/sessions', { method: 'POST', token: regA.data.token, body: {
      withUserId: regB.data.user.id, skill: 'Python', title: 'Python intro',
      startsAt: new Date(Date.now() + 86400000).toISOString(),
    } });
    assert.equal(session.status, 201, JSON.stringify(session.data));
    await req(`/api/sessions/${session.data.session.id}`,
      { method: 'PATCH', token: regA.data.token, body: { status: 'completed' } });
    const review = await req('/api/reviews', { method: 'POST', token: regB.data.token,
      body: { toUserId: regA.data.user.id, rating: 5, comment: 'Clear Python teaching.' } });
    assert.equal(review.status, 201, JSON.stringify(review.data));

    const progress = await req('/api/progress', { method: 'POST', token: regA.data.token,
      body: { skill: 'Graphic Design', goal: 'Poster', percent: 30 } });
    assert.equal(progress.status, 201, JSON.stringify(progress.data));
    assert.equal(progress.data.progress.percent, 30);
  } finally {
    await close();
  }
});
