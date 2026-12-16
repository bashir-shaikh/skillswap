'use strict';

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { loadConfig } = require('./config');
const { createDb, hashPassword, verifyPassword, hashToken, insertSkills, now } = require('./db');
const { createMailer } = require('./email');
const { rateLimit } = require('./rate-limit');
const { computeMatch, rankMatches, normalizeSkill, normalizeSkillList } = require('./matching');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const LEVELS = ['beginner', 'intermediate', 'advanced', 'expert'];
const REPORT_REASONS = ['spam', 'harassment', 'inappropriate', 'scam', 'fake-profile', 'other'];

// A real scrypt hash of a throwaway password, verified against when the
// email is unknown so login timing does not reveal registered emails.
const DUMMY_HASH_PROMISE = hashPassword(crypto.randomBytes(16).toString('hex'));

/** Wrap an async route handler so rejections reach the error middleware. */
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function cleanString(value, max) {
  if (value === undefined || value === null) return '';
  return String(value).trim().slice(0, max);
}

/** Returns an error message, or null when the profile fields are valid. */
function validateProfileFields({ name, email, password, location, bio, languages, timezone, availability, teach, learn }, { requireAuthFields = false } = {}) {
  if (requireAuthFields || name !== undefined) {
    if (!name || String(name).trim().length < 2 || String(name).trim().length > 80) {
      return 'Please enter your name (2–80 characters).';
    }
  }
  if (requireAuthFields || email !== undefined) {
    if (!email || !EMAIL_RE.test(String(email).trim()) || String(email).length > 254) {
      return 'Please enter a valid email address.';
    }
  }
  if (requireAuthFields || password !== undefined) {
    if (!password || String(password).length < 8 || String(password).length > 128) {
      return 'Password must be between 8 and 128 characters.';
    }
  }
  if (location !== undefined && String(location).length > 80) return 'Location is too long (max 80 characters).';
  if (bio !== undefined && String(bio).length > 500) return 'Bio is too long (max 500 characters).';
  if (languages !== undefined && String(Array.isArray(languages) ? languages.join(', ') : languages).length > 160) {
    return 'Languages list is too long (max 160 characters).';
  }
  if (availability !== undefined && String(availability).length > 200) {
    return 'Availability is too long (max 200 characters).';
  }
  if (timezone) {
    try {
      Intl.DateTimeFormat('en-US', { timeZone: String(timezone) });
    } catch {
      return 'Please choose a valid timezone (e.g. Asia/Kolkata).';
    }
  }
  for (const [label, list] of [['teach', teach], ['learn', learn]]) {
    if (list === undefined) continue;
    if (!Array.isArray(list)) return `Skills you ${label} must be a list.`;
    if (list.length > 12) return `Please list at most 12 skills you ${label}.`;
    for (const item of list) {
      const skill = typeof item === 'string' ? item : item && item.skill;
      if (!skill || String(skill).trim().length > 50) return 'Each skill must be 1–50 characters.';
      const level = item && typeof item === 'object' ? item.level : undefined;
      if (level && !LEVELS.includes(String(level).toLowerCase())) {
        return `Skill level must be one of: ${LEVELS.join(', ')}.`;
      }
    }
  }
  return null;
}

function normaliseLanguages(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean).join(', ').slice(0, 160);
  return cleanString(value, 160);
}

/**
 * Build the Express app. Async because schema creation/migration and
 * optional demo seeding complete before the first request is served.
 *
 * options: a dbPath string (legacy/tests) or
 *   { config overrides…, dbPath, databaseUrl, pgClient, mailer }
 */
async function createApp(options = {}) {
  if (typeof options === 'string') options = { dbPath: options };
  const config = loadConfig(options);
  const db = createDb({
    config,
    databaseUrl: options.databaseUrl,
    dbPath: options.dbPath,
    pgClient: options.pgClient,
  });
  await db.init({ seedDemo: config.seedDemo });
  const mailer = options.mailer || createMailer(config);

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  // ---------- security headers + CORS (same-origin by default) ----------
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data:; connect-src 'self'; font-src 'self'; " +
        "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Cross-Origin-Opener-Policy': 'same-origin',
    });
    if (config.isProduction) {
      res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    const origin = req.get('origin');
    if (config.corsOrigin && origin === config.corsOrigin) {
      res.set({
        'Access-Control-Allow-Origin': config.corsOrigin,
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        Vary: 'Origin',
      });
      if (req.method === 'OPTIONS') return res.sendStatus(204);
    } else if (req.method === 'OPTIONS' && req.path.startsWith('/api')) {
      // Same-origin app: cross-origin API access is not offered.
      return res.sendStatus(204);
    }
    return next();
  });

  app.use(express.json({ limit: '100kb' }));
  app.use(express.static(path.join(__dirname, '..', 'public'), {
    maxAge: config.isProduction ? '1h' : 0,
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) res.set('Cache-Control', 'no-cache');
    },
  }));

  const authLimiter = rateLimit({
    ...config.rateLimits.auth,
    message: 'Too many attempts. Please wait a few minutes and try again.',
  });
  const connectionLimiter = rateLimit({
    ...config.rateLimits.connection,
    keyFn: (req) => `user:${req.user ? req.user.id : req.ip}`,
    message: 'You have sent many connection requests recently. Please wait before sending more.',
  });
  const reportLimiter = rateLimit({
    ...config.rateLimits.report,
    keyFn: (req) => `user:${req.user ? req.user.id : req.ip}`,
    message: 'Too many reports recently. Please wait before sending more.',
  });

  // ---------- helpers ----------
  const badRequest = (res, msg) => res.status(400).json({ error: msg });
  const userRow = (id) => db.one('SELECT * FROM users WHERE id = $1', [id]);

  async function buildPublicUsers(rows, { selfId = null } = {}) {
    if (!rows.length) return [];
    const skills = await db.all(
      'SELECT user_id, kind, skill, level FROM user_skills ORDER BY skill'
    );
    const ratings = await db.all(
      `SELECT to_user_id, AVG(rating) AS avg, CAST(COUNT(*) AS INTEGER) AS n
       FROM reviews GROUP BY to_user_id`
    );
    const skillsByUser = new Map();
    for (const s of skills) {
      if (!skillsByUser.has(s.user_id)) skillsByUser.set(s.user_id, { teach: [], learn: [] });
      skillsByUser.get(s.user_id)[s.kind].push({ skill: s.skill, level: s.level });
    }
    const ratingByUser = new Map(ratings.map((r) => [r.to_user_id, r]));
    return rows.map((row) => {
      const r = ratingByUser.get(row.id);
      const userSkills = skillsByUser.get(row.id) || { teach: [], learn: [] };
      const user = {
        id: row.id,
        name: row.name,
        location: row.location || '',
        bio: row.bio || '',
        languages: row.languages || '',
        timezone: row.timezone || '',
        availability: row.availability || '',
        emailVerified: Boolean(row.email_verified),
        isDemo: Boolean(row.is_demo),
        teach: userSkills.teach,
        learn: userSkills.learn,
        rating: r && Number(r.n) ? Math.round(Number(r.avg) * 10) / 10 : null,
        reviewCount: r ? Number(r.n) : 0,
      };
      // Email addresses are private: only ever returned to their owner.
      if (selfId === row.id) user.email = row.email;
      return user;
    });
  }

  async function publicUser(row, opts) {
    if (!row) return null;
    return (await buildPublicUsers([row], opts))[0];
  }

  /** Ids blocked in either direction relative to `userId`. */
  async function blockedIds(userId) {
    if (!userId) return new Set();
    const rows = await db.all(
      'SELECT blocker_id, blocked_id FROM blocks WHERE blocker_id = $1 OR blocked_id = $1',
      [userId]
    );
    return new Set(rows.map((r) => (r.blocker_id === userId ? r.blocked_id : r.blocker_id)));
  }

  async function isBlockedEither(a, b) {
    const row = await db.one(
      `SELECT id FROM blocks WHERE (blocker_id = $1 AND blocked_id = $2)
       OR (blocker_id = $2 AND blocked_id = $1)`,
      [a, b]
    );
    return Boolean(row);
  }

  async function visibleUsers(viewerId) {
    const [rows, blocked] = await Promise.all([
      db.all('SELECT * FROM users ORDER BY name'),
      blockedIds(viewerId),
    ]);
    return buildPublicUsers(rows.filter((r) => !blocked.has(r.id)), { selfId: viewerId });
  }

  async function resolveSession(req) {
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return null;
    const session = await db.one(
      'SELECT user_id, expires_at FROM auth_sessions WHERE token_hash = $1',
      [hashToken(token)]
    );
    if (!session) return null;
    if (!session.expires_at || new Date(session.expires_at) <= new Date()) {
      await db.query('DELETE FROM auth_sessions WHERE token_hash = $1', [hashToken(token)]);
      return null;
    }
    const user = await userRow(session.user_id);
    return user ? { user, token } : null;
  }

  const auth = wrap(async (req, res, next) => {
    const resolved = await resolveSession(req);
    if (!resolved) return res.status(401).json({ error: 'Please log in first.' });
    req.user = resolved.user;
    req.token = resolved.token;
    return next();
  });

  const optionalAuth = wrap(async (req, _res, next) => {
    const resolved = await resolveSession(req);
    req.user = resolved ? resolved.user : null;
    return next();
  });

  async function issueToken(userId) {
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + config.tokenTtlDays * 24 * 60 * 60 * 1000).toISOString();
    await db.query(
      'INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)',
      [hashToken(token), userId, now(), expiresAt]
    );
    return token;
  }

  /** Create a single-use verify/reset token; returns the raw token for emailing. */
  async function issueActionToken(userId, purpose, ttlMs) {
    await db.query(
      'DELETE FROM auth_tokens WHERE user_id = $1 AND purpose = $2 AND used_at = $3',
      [userId, purpose, '']
    );
    const token = crypto.randomBytes(32).toString('hex');
    await db.query(
      `INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, purpose, hashToken(token), new Date(Date.now() + ttlMs).toISOString(), now()]
    );
    return token;
  }

  async function consumeActionToken(token, purpose) {
    if (!token || typeof token !== 'string') return null;
    const row = await db.one(
      'SELECT * FROM auth_tokens WHERE token_hash = $1 AND purpose = $2',
      [hashToken(token), purpose]
    );
    if (!row || row.used_at || new Date(row.expires_at) <= new Date()) return null;
    await db.query('UPDATE auth_tokens SET used_at = $1 WHERE id = $2', [now(), row.id]);
    return row.user_id;
  }

  async function sendVerification(user) {
    const token = await issueActionToken(user.id, 'verify_email', 24 * 60 * 60 * 1000);
    await mailer.sendVerification(user.email, user.name, token);
  }

  async function areConnected(a, b) {
    const row = await db.one(
      `SELECT id FROM connections WHERE status = 'accepted' AND
       ((from_user_id = $1 AND to_user_id = $2) OR (from_user_id = $2 AND to_user_id = $1))`,
      [a, b]
    );
    return Boolean(row);
  }

  // ---------- health / config / stats ----------
  app.get('/api/health', wrap(async (_req, res) => {
    try {
      await db.query('SELECT 1 AS ok');
      res.json({ ok: true, service: 'skillswap', database: db.type, demoEnabled: config.seedDemo });
    } catch {
      res.status(503).json({ ok: false, service: 'skillswap', error: 'Database unavailable.' });
    }
  }));

  app.get('/api/config', (_req, res) => {
    res.json({
      demoEnabled: config.seedDemo,
      requireEmailVerification: config.requireEmailVerification,
      supportEmail: config.supportEmail,
    });
  });

  app.get('/api/stats', wrap(async (_req, res) => {
    const one = async (sql) => Number((await db.one(sql)).n);
    res.json({
      users: await one('SELECT CAST(COUNT(*) AS INTEGER) AS n FROM users'),
      skills: await one('SELECT CAST(COUNT(DISTINCT skill) AS INTEGER) AS n FROM user_skills'),
      connections: await one("SELECT CAST(COUNT(*) AS INTEGER) AS n FROM connections WHERE status = 'accepted'"),
      sessions: await one('SELECT CAST(COUNT(*) AS INTEGER) AS n FROM learning_sessions'),
    });
  }));

  // ---------- auth ----------
  app.post('/api/auth/register', authLimiter, wrap(async (req, res) => {
    const body = req.body || {};
    const fields = {
      name: body.name, email: body.email, password: body.password,
      location: body.location, bio: body.bio, languages: body.languages,
      timezone: body.timezone, availability: body.availability,
      teach: body.teach ?? [], learn: body.learn ?? [],
    };
    const error = validateProfileFields(fields, { requireAuthFields: true });
    if (error) return badRequest(res, error);

    const email = String(body.email).trim().toLowerCase();
    const existing = await db.one('SELECT id FROM users WHERE email = $1', [email]);
    if (existing) {
      // Generic on purpose: do not confirm whether an email is registered.
      return badRequest(res, 'Unable to create an account with those details. If you already have an account, try logging in or resetting your password.');
    }

    let inserted;
    try {
      inserted = await db.one(
        `INSERT INTO users (name, email, password_hash, location, bio, languages, timezone,
                            availability, email_verified, is_demo, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, 0, $9) RETURNING id`,
        [cleanString(body.name, 80), email, await hashPassword(String(body.password)),
         cleanString(body.location, 80), cleanString(body.bio, 500),
         normaliseLanguages(body.languages), cleanString(body.timezone, 64),
         cleanString(body.availability, 200), now()]
      );
    } catch (err) {
      if (/unique|duplicate/i.test(err.message || '')) {
        return badRequest(res, 'Unable to create an account with those details. If you already have an account, try logging in or resetting your password.');
      }
      throw err;
    }
    await insertSkills(db, inserted.id, fields.teach, fields.learn);
    const user = await userRow(inserted.id);
    // Verification email failures must not lose the new account.
    try { await sendVerification(user); } catch (err) { console.error('[email]', err.message); }

    const publicSelf = await publicUser(user, { selfId: user.id });
    if (config.requireEmailVerification) {
      return res.status(201).json({ user: publicSelf, verificationRequired: true });
    }
    return res.status(201).json({ token: await issueToken(user.id), user: publicSelf });
  }));

  app.post('/api/auth/login', authLimiter, wrap(async (req, res) => {
    const { email, password } = req.body || {};
    const row = email
      ? await db.one('SELECT * FROM users WHERE email = $1', [String(email).trim().toLowerCase()])
      : null;
    const passwordOk = await verifyPassword(
      String(password || ''), row ? row.password_hash : await DUMMY_HASH_PROMISE
    );
    if (!row || !passwordOk) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (config.requireEmailVerification && !row.email_verified) {
      return res.status(403).json({
        error: 'Please verify your email first. Check your inbox for the verification link.',
        verificationRequired: true,
      });
    }
    return res.json({
      token: await issueToken(row.id),
      user: await publicUser(row, { selfId: row.id }),
    });
  }));

  app.post('/api/auth/logout', auth, wrap(async (req, res) => {
    await db.query('DELETE FROM auth_sessions WHERE token_hash = $1', [hashToken(req.token)]);
    res.json({ ok: true });
  }));

  app.post('/api/auth/verify-email', authLimiter, wrap(async (req, res) => {
    const userId = await consumeActionToken(req.body && req.body.token, 'verify_email');
    if (!userId) return badRequest(res, 'This verification link is invalid or has expired. Log in and request a new one.');
    await db.query('UPDATE users SET email_verified = 1 WHERE id = $1', [userId]);
    return res.json({ ok: true, message: 'Email verified. You can now log in.' });
  }));

  app.post('/api/auth/resend-verification', auth, authLimiter, wrap(async (req, res) => {
    if (req.user.email_verified) return res.json({ ok: true, message: 'Your email is already verified.' });
    try { await sendVerification(req.user); } catch (err) { console.error('[email]', err.message); }
    return res.json({ ok: true, message: 'Verification email sent. Check your inbox.' });
  }));

  app.post('/api/auth/forgot-password', authLimiter, wrap(async (req, res) => {
    const email = String((req.body && req.body.email) || '').trim().toLowerCase();
    // Always the same response, whether or not the account exists.
    const generic = {
      ok: true,
      message: 'If an account exists for that email, a password reset link has been sent.',
    };
    if (!EMAIL_RE.test(email)) return res.json(generic);
    const user = await db.one('SELECT * FROM users WHERE email = $1', [email]);
    if (user) {
      const token = await issueActionToken(user.id, 'password_reset', 60 * 60 * 1000);
      try {
        await mailer.sendPasswordReset(user.email, user.name, token);
      } catch (err) {
        console.error('[email]', err.message);
      }
    }
    return res.json(generic);
  }));

  app.post('/api/auth/reset-password', authLimiter, wrap(async (req, res) => {
    const { token, password } = req.body || {};
    const error = validateProfileFields({ password });
    if (error) return badRequest(res, error);
    const userId = await consumeActionToken(token, 'password_reset');
    if (!userId) return badRequest(res, 'This reset link is invalid or has expired. Request a new one.');
    await db.query('UPDATE users SET password_hash = $1 WHERE id = $2',
      [await hashPassword(String(password)), userId]);
    // A password reset signs out every existing session.
    await db.query('DELETE FROM auth_sessions WHERE user_id = $1', [userId]);
    return res.json({ ok: true, message: 'Password updated. Please log in with your new password.' });
  }));

  // ---------- own profile / account ----------
  app.get('/api/me', auth, wrap(async (req, res) => {
    res.json({ user: await publicUser(req.user, { selfId: req.user.id }) });
  }));

  app.put('/api/me/profile', auth, wrap(async (req, res) => {
    const body = req.body || {};
    const error = validateProfileFields({
      name: body.name ?? req.user.name,
      location: body.location, bio: body.bio, languages: body.languages,
      timezone: body.timezone, availability: body.availability,
      teach: body.teach, learn: body.learn,
    });
    if (error) return badRequest(res, error);
    await db.query(
      `UPDATE users SET name = $1, location = $2, bio = $3, languages = $4,
              timezone = $5, availability = $6 WHERE id = $7`,
      [cleanString(body.name ?? req.user.name, 80),
       cleanString(body.location ?? req.user.location, 80),
       cleanString(body.bio ?? req.user.bio, 500),
       body.languages === undefined ? (req.user.languages || '') : normaliseLanguages(body.languages),
       cleanString(body.timezone ?? req.user.timezone, 64),
       cleanString(body.availability ?? req.user.availability, 200),
       req.user.id]
    );
    if (Array.isArray(body.teach) || Array.isArray(body.learn)) {
      await db.query('DELETE FROM user_skills WHERE user_id = $1', [req.user.id]);
      await insertSkills(db, req.user.id, body.teach || [], body.learn || []);
    }
    res.json({ user: await publicUser(await userRow(req.user.id), { selfId: req.user.id }) });
  }));

  app.get('/api/me/export', auth, wrap(async (req, res) => {
    const id = req.user.id;
    const [profile, connections, messages, sessions, reviewsGiven, reviewsReceived, progress, blocks, reports] =
      await Promise.all([
        publicUser(req.user, { selfId: id }),
        db.all('SELECT * FROM connections WHERE from_user_id = $1 OR to_user_id = $1', [id]),
        db.all('SELECT * FROM messages WHERE from_user_id = $1 OR to_user_id = $1 ORDER BY created_at, id', [id]),
        db.all('SELECT * FROM learning_sessions WHERE host_user_id = $1 OR partner_user_id = $1', [id]),
        db.all('SELECT * FROM reviews WHERE from_user_id = $1', [id]),
        db.all('SELECT * FROM reviews WHERE to_user_id = $1', [id]),
        db.all('SELECT * FROM progress WHERE user_id = $1', [id]),
        db.all('SELECT blocked_id, created_at FROM blocks WHERE blocker_id = $1', [id]),
        db.all('SELECT reported_id, reason, details, status, created_at FROM reports WHERE reporter_id = $1', [id]),
      ]);
    res.set('Content-Disposition', 'attachment; filename="skillswap-my-data.json"');
    res.json({
      exportedAt: now(),
      profile, connections, messages, sessions,
      reviewsGiven, reviewsReceived, progress, blocks, reports,
    });
  }));

  app.delete('/api/me', auth, wrap(async (req, res) => {
    const password = String((req.body && req.body.password) || '');
    if (!(await verifyPassword(password, req.user.password_hash))) {
      return res.status(401).json({ error: 'Please confirm your password to delete your account.' });
    }
    const id = req.user.id;
    // Explicit deletes (in FK-safe order) so account removal works the same
    // on databases created before ON DELETE CASCADE was added.
    for (const sql of [
      'DELETE FROM reports WHERE reporter_id = $1 OR reported_id = $1',
      'DELETE FROM blocks WHERE blocker_id = $1 OR blocked_id = $1',
      'DELETE FROM reviews WHERE from_user_id = $1 OR to_user_id = $1',
      'DELETE FROM progress WHERE user_id = $1',
      'DELETE FROM messages WHERE from_user_id = $1 OR to_user_id = $1',
      'DELETE FROM learning_sessions WHERE host_user_id = $1 OR partner_user_id = $1',
      'DELETE FROM connections WHERE from_user_id = $1 OR to_user_id = $1',
      'DELETE FROM auth_tokens WHERE user_id = $1',
      'DELETE FROM auth_sessions WHERE user_id = $1',
      'DELETE FROM user_skills WHERE user_id = $1',
      'DELETE FROM users WHERE id = $1',
    ]) {
      await db.query(sql, [id]);
    }
    return res.json({ ok: true, message: 'Your account and data have been deleted.' });
  }));

  // ---------- explore & matching ----------
  app.get('/api/users', optionalAuth, wrap(async (req, res) => {
    const search = cleanString(req.query.search, 100).toLowerCase();
    const skill = normalizeSkill(cleanString(req.query.skill, 50));
    const location = cleanString(req.query.location, 80).toLowerCase();
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);

    let users = await visibleUsers(req.user ? req.user.id : null);
    if (req.user) users = users.filter((u) => u.id !== req.user.id);
    if (search) {
      users = users.filter((u) =>
        [u.name, u.bio, u.location, u.languages,
         ...u.teach.map((s) => s.skill), ...u.learn.map((s) => s.skill)]
          .join(' ').toLowerCase().includes(search));
    }
    if (skill) {
      users = users.filter((u) => [...u.teach, ...u.learn].some((s) => s.skill.includes(skill)));
    }
    if (location) users = users.filter((u) => u.location.toLowerCase().includes(location));

    if (req.user) {
      const me = await publicUser(req.user, { selfId: req.user.id });
      users = users.map((u) => ({ ...u, match: computeMatch(me, u) }))
        .sort((a, b) => b.match.score - a.match.score);
    }
    res.json({ users: users.slice(offset, offset + limit), total: users.length });
  }));

  app.get('/api/users/:id', optionalAuth, wrap(async (req, res) => {
    const row = await userRow(Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'User not found.' });
    if (req.user && req.user.id !== row.id && (await isBlockedEither(req.user.id, row.id))) {
      return res.status(404).json({ error: 'User not found.' });
    }
    const user = await publicUser(row, { selfId: req.user ? req.user.id : null });
    if (req.user && req.user.id !== row.id) {
      user.match = computeMatch(await publicUser(req.user, { selfId: req.user.id }), user);
    }
    return res.json({ user });
  }));

  app.get('/api/matches', auth, wrap(async (req, res) => {
    const me = await publicUser(req.user, { selfId: req.user.id });
    const candidates = await visibleUsers(req.user.id);
    const ranked = rankMatches(me, candidates).map(({ user, match }) => ({ ...user, match }));
    res.json({ matches: ranked.slice(0, 50) });
  }));

  // ---------- connections ----------
  app.post('/api/connections', auth, connectionLimiter, wrap(async (req, res) => {
    const toUserId = Number(req.body && req.body.toUserId);
    const message = String((req.body && req.body.message) || '').trim();
    if (message.length > 500) return badRequest(res, 'Connection message is too long (max 500 characters).');
    if (!toUserId || toUserId === req.user.id) return badRequest(res, 'Choose another user to connect with.');
    if (!(await userRow(toUserId)) || (await isBlockedEither(req.user.id, toUserId))) {
      return res.status(404).json({ error: 'User not found.' });
    }
    const existing = await db.one(
      `SELECT * FROM connections WHERE (from_user_id = $1 AND to_user_id = $2)
       OR (from_user_id = $2 AND to_user_id = $1)`,
      [req.user.id, toUserId]
    );
    if (existing) {
      return res.status(409).json({
        error: existing.status === 'accepted'
          ? 'You are already connected.' : 'A connection request already exists.',
        connection: existing,
      });
    }
    const inserted = await db.one(
      `INSERT INTO connections (from_user_id, to_user_id, message, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $4) RETURNING id`,
      [req.user.id, toUserId, message, now()]
    );
    return res.status(201).json({
      connection: await db.one('SELECT * FROM connections WHERE id = $1', [inserted.id]),
    });
  }));

  app.get('/api/connections', auth, wrap(async (req, res) => {
    const [rows, blocked] = await Promise.all([
      db.all(
        `SELECT * FROM connections WHERE from_user_id = $1 OR to_user_id = $1
         ORDER BY created_at DESC, id DESC`,
        [req.user.id]
      ),
      blockedIds(req.user.id),
    ]);
    const visible = rows.filter((c) =>
      !blocked.has(c.from_user_id === req.user.id ? c.to_user_id : c.from_user_id));
    const otherRows = [];
    for (const c of visible) {
      otherRows.push(await userRow(c.from_user_id === req.user.id ? c.to_user_id : c.from_user_id));
    }
    const others = await buildPublicUsers(otherRows.filter(Boolean), { selfId: req.user.id });
    const otherById = new Map(others.map((u) => [u.id, u]));
    res.json({
      connections: visible.map((c) => ({
        ...c,
        direction: c.from_user_id === req.user.id ? 'outgoing' : 'incoming',
        otherUser: otherById.get(c.from_user_id === req.user.id ? c.to_user_id : c.from_user_id),
      })),
    });
  }));

  app.patch('/api/connections/:id', auth, wrap(async (req, res) => {
    const status = req.body && req.body.status;
    if (!['accepted', 'declined'].includes(status)) return badRequest(res, 'Status must be accepted or declined.');
    const conn = await db.one('SELECT * FROM connections WHERE id = $1', [Number(req.params.id)]);
    if (!conn) return res.status(404).json({ error: 'Connection not found.' });
    if (conn.to_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the recipient can respond to this request.' });
    }
    if (status === 'accepted' && (await isBlockedEither(req.user.id, conn.from_user_id))) {
      return res.status(403).json({ error: 'You cannot connect with this user.' });
    }
    await db.query('UPDATE connections SET status = $1, updated_at = $2 WHERE id = $3',
      [status, now(), conn.id]);
    return res.json({ connection: await db.one('SELECT * FROM connections WHERE id = $1', [conn.id]) });
  }));

  // ---------- messaging (connected, non-blocked users only) ----------
  async function canInteract(a, b) {
    return (await areConnected(a, b)) && !(await isBlockedEither(a, b));
  }

  app.get('/api/messages/:userId', auth, wrap(async (req, res) => {
    const otherId = Number(req.params.userId);
    if (!(await canInteract(req.user.id, otherId))) {
      return res.status(403).json({ error: 'You can only message users you are connected with.' });
    }
    const messages = await db.all(
      `SELECT * FROM messages WHERE (from_user_id = $1 AND to_user_id = $2)
       OR (from_user_id = $2 AND to_user_id = $1) ORDER BY created_at, id`,
      [req.user.id, otherId]
    );
    return res.json({ messages, otherUser: await publicUser(await userRow(otherId)) });
  }));

  app.post('/api/messages', auth, wrap(async (req, res) => {
    const toUserId = Number(req.body && req.body.toUserId);
    const body = String((req.body && req.body.body) || '').trim();
    if (!body) return badRequest(res, 'Message cannot be empty.');
    if (body.length > 2000) return badRequest(res, 'Message is too long (max 2000 characters).');
    if (!(await canInteract(req.user.id, toUserId))) {
      return res.status(403).json({ error: 'You can only message users you are connected with.' });
    }
    const inserted = await db.one(
      'INSERT INTO messages (from_user_id, to_user_id, body, created_at) VALUES ($1, $2, $3, $4) RETURNING id',
      [req.user.id, toUserId, body, now()]
    );
    return res.status(201).json({
      message: await db.one('SELECT * FROM messages WHERE id = $1', [inserted.id]),
    });
  }));

  // ---------- learning sessions ----------
  app.post('/api/sessions', auth, wrap(async (req, res) => {
    const { withUserId, skill, title, startsAt, durationMinutes = 60, mode = 'online', notes = '' } = req.body || {};
    const partnerId = Number(withUserId);
    if (!partnerId || !skill || !startsAt) return badRequest(res, 'Partner, skill and start time are required.');
    if (String(skill).length > 50 || String(title || '').length > 160 || String(notes).length > 1000) {
      return badRequest(res, 'Session details are too long.');
    }
    const start = new Date(startsAt);
    if (Number.isNaN(start.getTime())) return badRequest(res, 'startsAt must be a valid date/time.');
    if (start.getTime() < Date.now() - 5 * 60 * 1000) {
      return badRequest(res, 'Please choose a future date and time for the session.');
    }
    if (!(await canInteract(req.user.id, partnerId))) {
      return res.status(403).json({ error: 'Connect with this user before scheduling a session.' });
    }
    const inserted = await db.one(
      `INSERT INTO learning_sessions
         (host_user_id, partner_user_id, skill, title, starts_at, duration_minutes, mode, notes, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [req.user.id, partnerId, normalizeSkill(String(skill)),
       cleanString(title || `${skill} session`, 160), start.toISOString(),
       Math.min(480, Math.max(15, Number(durationMinutes) || 60)),
       mode === 'in-person' ? 'in-person' : 'online', cleanString(notes, 1000), now()]
    );
    return res.status(201).json({
      session: await db.one('SELECT * FROM learning_sessions WHERE id = $1', [inserted.id]),
    });
  }));

  app.get('/api/sessions', auth, wrap(async (req, res) => {
    const rows = await db.all(
      `SELECT * FROM learning_sessions WHERE host_user_id = $1 OR partner_user_id = $1
       ORDER BY starts_at, id`,
      [req.user.id]
    );
    const otherRows = [];
    for (const s of rows) {
      otherRows.push(await userRow(s.host_user_id === req.user.id ? s.partner_user_id : s.host_user_id));
    }
    const others = await buildPublicUsers(otherRows.filter(Boolean), { selfId: req.user.id });
    const otherById = new Map(others.map((u) => [u.id, u]));
    res.json({
      sessions: rows.map((s) => ({
        ...s,
        otherUser: otherById.get(s.host_user_id === req.user.id ? s.partner_user_id : s.host_user_id),
      })),
    });
  }));

  app.patch('/api/sessions/:id', auth, wrap(async (req, res) => {
    const status = req.body && req.body.status;
    if (!['completed', 'cancelled', 'scheduled'].includes(status)) return badRequest(res, 'Invalid session status.');
    const session = await db.one('SELECT * FROM learning_sessions WHERE id = $1', [Number(req.params.id)]);
    if (!session) return res.status(404).json({ error: 'Session not found.' });
    if (![session.host_user_id, session.partner_user_id].includes(req.user.id)) {
      return res.status(403).json({ error: 'You are not part of this session.' });
    }
    await db.query('UPDATE learning_sessions SET status = $1 WHERE id = $2', [status, session.id]);
    return res.json({ session: await db.one('SELECT * FROM learning_sessions WHERE id = $1', [session.id]) });
  }));

  // ---------- reviews (only after a completed session together) ----------
  app.post('/api/reviews', auth, wrap(async (req, res) => {
    const toUserId = Number(req.body && req.body.toUserId);
    const rating = Number(req.body && req.body.rating);
    const comment = String((req.body && req.body.comment) || '').trim();
    if (!toUserId || toUserId === req.user.id) return badRequest(res, 'Choose another user to review.');
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return badRequest(res, 'Rating must be 1–5.');
    if (comment.length > 1000) return badRequest(res, 'Review is too long (max 1000 characters).');
    if (await isBlockedEither(req.user.id, toUserId)) {
      return res.status(403).json({ error: 'You cannot review this user.' });
    }

    // A review must be backed by a completed session between the two users
    // that this reviewer has not already reviewed. This is what makes
    // ratings trustworthy instead of drive-by scores.
    let session;
    const requestedSessionId = Number(req.body && req.body.sessionId) || null;
    if (requestedSessionId) {
      session = await db.one(
        `SELECT * FROM learning_sessions WHERE id = $1 AND status = 'completed' AND
         ((host_user_id = $2 AND partner_user_id = $3)
          OR (host_user_id = $3 AND partner_user_id = $2))`,
        [requestedSessionId, req.user.id, toUserId]
      );
    } else {
      const completed = await db.all(
        `SELECT * FROM learning_sessions WHERE status = 'completed' AND
         ((host_user_id = $1 AND partner_user_id = $2)
          OR (host_user_id = $2 AND partner_user_id = $1))
         ORDER BY starts_at DESC, id DESC`,
        [req.user.id, toUserId]
      );
      const reviewed = new Set((await db.all(
        'SELECT session_id FROM reviews WHERE from_user_id = $1 AND session_id IS NOT NULL',
        [req.user.id]
      )).map((r) => r.session_id));
      session = completed.find((s) => !reviewed.has(s.id)) || null;
    }
    if (!session) {
      return res.status(403).json({
        error: 'Reviews open after you complete a learning session together. Schedule a session, complete it, then review your partner.',
      });
    }
    const already = await db.one(
      'SELECT id FROM reviews WHERE from_user_id = $1 AND session_id = $2',
      [req.user.id, session.id]
    );
    if (already) return res.status(409).json({ error: 'You have already reviewed this session.' });

    const inserted = await db.one(
      `INSERT INTO reviews (from_user_id, to_user_id, session_id, rating, skill, comment, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [req.user.id, toUserId, session.id, rating,
       normalizeSkill(String((req.body && req.body.skill) || session.skill || '')),
       comment, now()]
    );
    return res.status(201).json({
      review: await db.one('SELECT * FROM reviews WHERE id = $1', [inserted.id]),
    });
  }));

  app.get('/api/users/:id/reviews', optionalAuth, wrap(async (req, res) => {
    const targetId = Number(req.params.id);
    if (req.user && req.user.id !== targetId && (await isBlockedEither(req.user.id, targetId))) {
      return res.status(404).json({ error: 'User not found.' });
    }
    const rows = await db.all(
      'SELECT * FROM reviews WHERE to_user_id = $1 ORDER BY created_at DESC, id DESC', [targetId]
    );
    const fromRows = [];
    for (const r of rows) fromRows.push(await userRow(r.from_user_id));
    const fromUsers = await buildPublicUsers(fromRows.filter(Boolean), { selfId: req.user ? req.user.id : null });
    const byId = new Map(fromUsers.map((u) => [u.id, u]));
    return res.json({ reviews: rows.map((r) => ({ ...r, fromUser: byId.get(r.from_user_id) })) });
  }));

  // ---------- progress tracking ----------
  app.get('/api/progress', auth, wrap(async (req, res) => {
    res.json({
      progress: await db.all('SELECT * FROM progress WHERE user_id = $1 ORDER BY skill', [req.user.id]),
    });
  }));

  app.post('/api/progress', auth, wrap(async (req, res) => {
    const skill = normalizeSkill(String((req.body && req.body.skill) || ''));
    if (!skill || skill.length > 50) return badRequest(res, 'Skill is required (max 50 characters).');
    if (String(req.body.goal || '').length > 200 || String(req.body.notes || '').length > 1000) {
      return badRequest(res, 'Progress details are too long.');
    }
    const percent = Math.min(100, Math.max(0, Number(req.body.percent) || 0));
    await db.query(
      `INSERT INTO progress (user_id, skill, goal, percent, notes, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, skill) DO UPDATE SET
         goal = excluded.goal, percent = excluded.percent, notes = excluded.notes,
         updated_at = excluded.updated_at`,
      [req.user.id, skill, cleanString(req.body.goal, 200), percent,
       cleanString(req.body.notes, 1000), now()]
    );
    return res.status(201).json({
      progress: await db.one('SELECT * FROM progress WHERE user_id = $1 AND skill = $2', [req.user.id, skill]),
    });
  }));

  // ---------- trust & safety: block + report ----------
  app.post('/api/blocks', auth, wrap(async (req, res) => {
    const userId = Number(req.body && req.body.userId);
    if (!userId || userId === req.user.id) return badRequest(res, 'Choose another user to block.');
    if (!(await userRow(userId))) return res.status(404).json({ error: 'User not found.' });
    await db.query(
      `INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES ($1, $2, $3)
       ON CONFLICT (blocker_id, blocked_id) DO NOTHING`,
      [req.user.id, userId, now()]
    );
    // Any pending request between the two is withdrawn.
    await db.query(
      `UPDATE connections SET status = 'declined', updated_at = $3
       WHERE status = 'pending' AND ((from_user_id = $1 AND to_user_id = $2)
          OR (from_user_id = $2 AND to_user_id = $1))`,
      [req.user.id, userId, now()]
    );
    return res.status(201).json({ ok: true, message: 'User blocked. They can no longer contact you or see your profile.' });
  }));

  app.get('/api/blocks', auth, wrap(async (req, res) => {
    const rows = await db.all(
      'SELECT blocked_id, created_at FROM blocks WHERE blocker_id = $1 ORDER BY created_at DESC',
      [req.user.id]
    );
    const userRows = [];
    for (const r of rows) userRows.push(await userRow(r.blocked_id));
    const users = await buildPublicUsers(userRows.filter(Boolean), { selfId: req.user.id });
    const byId = new Map(users.map((u) => [u.id, u]));
    res.json({ blocks: rows.map((r) => ({ ...r, user: byId.get(r.blocked_id) })) });
  }));

  app.delete('/api/blocks/:userId', auth, wrap(async (req, res) => {
    await db.query('DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = $2',
      [req.user.id, Number(req.params.userId)]);
    res.json({ ok: true, message: 'User unblocked.' });
  }));

  app.post('/api/reports', auth, reportLimiter, wrap(async (req, res) => {
    const userId = Number(req.body && req.body.userId);
    const reason = String((req.body && req.body.reason) || '');
    const details = String((req.body && req.body.details) || '').trim();
    if (!userId || userId === req.user.id) return badRequest(res, 'Choose another user to report.');
    if (!REPORT_REASONS.includes(reason)) {
      return badRequest(res, `Reason must be one of: ${REPORT_REASONS.join(', ')}.`);
    }
    if (details.length > 1000) return badRequest(res, 'Report details are too long (max 1000 characters).');
    if (!(await userRow(userId))) return res.status(404).json({ error: 'User not found.' });
    const open = await db.one(
      `SELECT id FROM reports WHERE reporter_id = $1 AND reported_id = $2 AND status = 'open'`,
      [req.user.id, userId]
    );
    if (open) return res.status(409).json({ error: 'You already have an open report about this user. We will review it.' });
    await db.query(
      'INSERT INTO reports (reporter_id, reported_id, reason, details, created_at) VALUES ($1, $2, $3, $4, $5)',
      [req.user.id, userId, reason, details, now()]
    );
    return res.status(201).json({ ok: true, message: 'Thanks — your report has been received and will be reviewed.' });
  }));

  // ---------- pages / fallbacks ----------
  const indexPage = path.join(__dirname, '..', 'public', 'index.html');
  for (const route of ['/verify-email', '/reset-password']) {
    app.get(route, (_req, res) => res.sendFile(indexPage));
  }
  app.get('/privacy', (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'privacy.html')));
  app.get('/terms', (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'terms.html')));

  app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Request body must be valid JSON.' });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request is too large.' });
    }
    console.error('[error]', req.method, req.path, err && err.message);
    return res.status(500).json({
      error: config.isProduction ? 'Something went wrong. Please try again.' : (err && err.message) || 'Server error.',
    });
  });

  // Exposed for tests / graceful shutdown. Never served over HTTP.
  app.locals.db = db;
  app.locals.config = config;
  app.locals.outbox = mailer.outbox;
  return app;
}

module.exports = { createApp, validateProfileFields };
