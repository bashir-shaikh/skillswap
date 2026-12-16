'use strict';

/**
 * Persistence layer with two interchangeable backends behind one async API:
 *
 *  - PostgreSQL (production) when DATABASE_URL is set — e.g. Neon.
 *    Data survives restarts/redeploys, which ephemeral hosts require.
 *  - SQLite via Node's built-in `node:sqlite` (local dev / tests) —
 *    zero-config, no native modules to compile.
 *
 * All SQL in the app is written once, in Postgres style ($1, $2, …) with
 * parameterised values only. The SQLite adapter translates placeholders.
 * Timestamps are ISO-8601 text supplied by the app so both dialects behave
 * identically. Schema is created/migrated automatically on boot
 * (CREATE TABLE IF NOT EXISTS + add-column-if-missing), so deploying a new
 * version never needs a manual migration step at this scale.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');
const { DEMO_USERS, DEMO_PASSWORD } = require('./seed-data');
const { normalizeSkillList } = require('./matching');

const scrypt = promisify(crypto.scrypt);
const now = () => new Date().toISOString();

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, 64);
  return `${salt}:${hash.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const candidate = await scrypt(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

/** SHA-256 of a bearer/action token; only the hash is ever stored. */
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function schemaSql(dialect) {
  const id = dialect === 'postgres'
    ? 'id SERIAL PRIMARY KEY'
    : 'id INTEGER PRIMARY KEY AUTOINCREMENT';
  return `
CREATE TABLE IF NOT EXISTS users (
  ${id},
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  location TEXT DEFAULT '',
  bio TEXT DEFAULT '',
  languages TEXT DEFAULT '',
  timezone TEXT DEFAULT '',
  availability TEXT DEFAULT '',
  email_verified INTEGER DEFAULT 0,
  is_demo INTEGER DEFAULT 0,
  created_at TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS user_skills (
  ${id},
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('teach','learn')),
  skill TEXT NOT NULL,
  level TEXT DEFAULT 'intermediate',
  UNIQUE (user_id, kind, skill)
);
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT DEFAULT '',
  expires_at TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS auth_tokens (
  ${id},
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify_email','password_reset')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT DEFAULT '',
  created_at TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS connections (
  ${id},
  from_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined')),
  created_at TEXT DEFAULT '',
  updated_at TEXT DEFAULT '',
  UNIQUE (from_user_id, to_user_id)
);
CREATE TABLE IF NOT EXISTS messages (
  ${id},
  from_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS learning_sessions (
  ${id},
  host_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  partner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  skill TEXT NOT NULL,
  title TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  duration_minutes INTEGER DEFAULT 60,
  mode TEXT DEFAULT 'online' CHECK (mode IN ('online','in-person')),
  notes TEXT DEFAULT '',
  status TEXT DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','cancelled')),
  created_at TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS reviews (
  ${id},
  from_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id INTEGER REFERENCES learning_sessions(id) ON DELETE SET NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  skill TEXT DEFAULT '',
  comment TEXT DEFAULT '',
  created_at TEXT DEFAULT '',
  UNIQUE (from_user_id, session_id)
);
CREATE TABLE IF NOT EXISTS progress (
  ${id},
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  skill TEXT NOT NULL,
  goal TEXT DEFAULT '',
  percent INTEGER DEFAULT 0 CHECK (percent BETWEEN 0 AND 100),
  notes TEXT DEFAULT '',
  updated_at TEXT DEFAULT '',
  UNIQUE (user_id, skill)
);
CREATE TABLE IF NOT EXISTS blocks (
  ${id},
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT DEFAULT '',
  UNIQUE (blocker_id, blocked_id)
);
CREATE TABLE IF NOT EXISTS reports (
  ${id},
  reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  details TEXT DEFAULT '',
  status TEXT DEFAULT 'open' CHECK (status IN ('open','reviewed','actioned','dismissed')),
  created_at TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_user_skills_user ON user_skills(user_id);
CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(from_user_id, to_user_id);
CREATE INDEX IF NOT EXISTS idx_connections_users ON connections(from_user_id, to_user_id);
CREATE INDEX IF NOT EXISTS idx_reviews_to ON reviews(to_user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_users ON learning_sessions(host_user_id, partner_user_id);
CREATE INDEX IF NOT EXISTS idx_blocks_blocker ON blocks(blocker_id);
`;
}

// Columns added after the first release; applied to pre-existing databases.
const ADDED_COLUMNS = [
  ['users', 'languages', "TEXT DEFAULT ''"],
  ['users', 'timezone', "TEXT DEFAULT ''"],
  ['users', 'availability', "TEXT DEFAULT ''"],
  ['users', 'email_verified', 'INTEGER DEFAULT 0'],
  ['auth_sessions', 'token_hash', "TEXT DEFAULT ''"],
  ['auth_sessions', 'expires_at', "TEXT DEFAULT ''"],
  ['reviews', 'session_id', 'INTEGER'],
];

class Db {
  constructor(type, impl) {
    this.type = type; // 'postgres' | 'sqlite'
    this.impl = impl;
  }

  /** Run parameterised SQL ($1-style). Returns { rows, rowCount }. */
  async query(sql, params = []) {
    const clean = params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p));
    if (this.type === 'postgres') {
      const result = await this.impl.query(sql, clean);
      return { rows: result.rows || [], rowCount: result.rowCount ?? (result.rows || []).length };
    }
    // SQLite: expand $n placeholders (a placeholder may repeat).
    const expanded = [];
    const translated = sql.replace(/\$(\d+)/g, (_m, n) => {
      expanded.push(clean[Number(n) - 1]);
      return '?';
    });
    const stmt = this.impl.prepare(translated);
    if (/^\s*(SELECT|WITH|PRAGMA)/i.test(translated) || /\bRETURNING\b/i.test(translated)) {
      const rows = stmt.all(...expanded);
      return { rows, rowCount: rows.length };
    }
    const info = stmt.run(...expanded);
    return { rows: [], rowCount: Number(info.changes) };
  }

  async one(sql, params) {
    const { rows } = await this.query(sql, params);
    return rows[0] || null;
  }

  async all(sql, params) {
    return (await this.query(sql, params)).rows;
  }

  async init({ seedDemo = false } = {}) {
    if (this.type === 'sqlite') this.impl.exec('PRAGMA foreign_keys = ON;');
    // CREATE TABLE statements run one by one: pg-mem and some managed
    // Postgres setups dislike multi-statement strings, and it keeps any
    // failure pinpointed to one statement.
    for (const statement of schemaSql(this.type).split(/;\s*\n/).map((s) => s.trim()).filter(Boolean)) {
      await this.query(statement);
    }
    await this.migrateColumns();
    if (seedDemo) await seedDemoData(this);
    return this;
  }

  async migrateColumns() {
    for (const [table, column, definition] of ADDED_COLUMNS) {
      let exists;
      if (this.type === 'postgres') {
        exists = await this.one(
          `SELECT column_name FROM information_schema.columns
           WHERE table_name = $1 AND column_name = $2`,
          [table, column]
        );
      } else {
        const cols = await this.all(`PRAGMA table_info(${table})`);
        exists = cols.some((c) => c.name === column);
      }
      if (!exists) {
        await this.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
    }
    // Sessions created before token hashing/expiry existed are invalid
    // under the new scheme; clear rows with no expiry so nobody is stuck
    // with a half-valid session.
    await this.query("DELETE FROM auth_sessions WHERE expires_at IS NULL OR expires_at = ''");
    await this.query(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_auth_sessions_token_hash ON auth_sessions(token_hash)'
    );
  }

  async close() {
    if (this.type === 'postgres') {
      if (this.impl.end) await this.impl.end();
    } else if (this.impl.close) {
      this.impl.close();
    }
  }
}

function postgresSsl(config) {
  const url = config.databaseUrl || '';
  if (config.databaseSsl === 'false' || /sslmode=disable/.test(url)) return false;
  if (config.databaseSsl === 'true' || /sslmode=(require|verify)/.test(url)) {
    return { rejectUnauthorized: false };
  }
  // Managed Postgres (Neon etc.) requires TLS; localhost usually has none.
  if (/@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url)) return false;
  return config.isProduction ? { rejectUnauthorized: false } : false;
}

/**
 * Create (but do not yet initialise) a database handle.
 * options: { config, databaseUrl, dbPath, pgClient (injected, for tests) }
 */
function createDb({ config = {}, databaseUrl, dbPath, pgClient } = {}) {
  if (pgClient) return new Db('postgres', pgClient);
  const url = databaseUrl ?? config.databaseUrl;
  if (url) {
    const { Pool } = require('pg');
    const pool = new Pool({
      connectionString: url,
      ssl: postgresSsl({ ...config, databaseUrl: url }),
      max: 5, // free-tier friendly; Neon free tier has modest connection limits
      idleTimeoutMillis: 30000,
    });
    pool.on('error', (err) => console.error('[db] Postgres pool error:', err.message));
    return new Db('postgres', pool);
  }
  const file = dbPath ?? config.dbPath ?? 'data/skillswap.db';
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  }
  const { DatabaseSync } = require('node:sqlite');
  return new Db('sqlite', new DatabaseSync(file));
}

async function insertSkills(db, userId, teach, learn) {
  for (const [kind, list] of [['teach', teach], ['learn', learn]]) {
    for (const s of normalizeSkillList(list)) {
      await db.query(
        `INSERT INTO user_skills (user_id, kind, skill, level) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, kind, skill) DO NOTHING`,
        [userId, kind, s.skill, s.level]
      );
    }
  }
}

async function seedDemoData(db) {
  const row = await db.one('SELECT CAST(COUNT(*) AS INTEGER) AS n FROM users');
  if (row.n > 0) return;

  const ids = {};
  // All demo accounts share one password, so hash it once (scrypt is
  // deliberately slow; hashing per-user would delay first startup).
  const demoHash = await hashPassword(DEMO_PASSWORD);
  for (const u of DEMO_USERS) {
    const inserted = await db.one(
      `INSERT INTO users (name, email, password_hash, location, bio, languages, timezone,
                          availability, email_verified, is_demo, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, 1, $9) RETURNING id`,
      [u.name, u.email, demoHash, u.location, u.bio, u.languages || 'English',
       u.timezone || 'Asia/Kolkata', u.availability || 'Weekends', now()]
    );
    ids[u.email] = inserted.id;
    await insertSkills(db, inserted.id, u.teach, u.learn);
  }

  const aarav = ids['aarav@demo.skillswap.app'];
  const priya = ids['priya@demo.skillswap.app'];
  const kabir = ids['kabir@demo.skillswap.app'];

  // A pre-accepted connection + conversation + sessions + reviews so a demo
  // login immediately shows every feature populated. All demo data.
  await db.query(
    `INSERT INTO connections (from_user_id, to_user_id, message, status, created_at, updated_at)
     VALUES ($1, $2, $3, 'accepted', $4, $4)`,
    [aarav, priya, 'Hi Priya! I can teach you Python if you teach me graphic design?', now()]
  );

  for (const [from, to, body] of [
    [priya, aarav, 'Deal! Let us start with design basics this weekend, then Python next week.'],
    [aarav, priya, 'Perfect. I will prepare a beginner Python plan for you.'],
  ]) {
    await db.query(
      'INSERT INTO messages (from_user_id, to_user_id, body, created_at) VALUES ($1, $2, $3, $4)',
      [from, to, body, now()]
    );
  }

  const insertSession = (host, partner, skill, title, startsAt, status, notes) => db.one(
    `INSERT INTO learning_sessions
       (host_user_id, partner_user_id, skill, title, starts_at, duration_minutes, mode, notes, status, created_at)
     VALUES ($1, $2, $3, $4, $5, 60, 'online', $6, $7, $8) RETURNING id`,
    [host, partner, skill, title, startsAt, notes, status, now()]
  );

  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  await insertSession(priya, aarav, 'graphic design', 'Graphic design basics — session 1',
    tomorrow, 'scheduled', 'Bring a poster idea you want to redesign.');
  // Completed sessions back the seeded reviews (reviews require one).
  const designSession = await insertSession(priya, aarav, 'graphic design',
    'Graphic design intro', yesterday, 'completed', '');
  const pythonSession = await insertSession(aarav, kabir, 'python',
    'Python fundamentals', yesterday, 'completed', '');

  for (const [from, to, sessionId, rating, skill, comment] of [
    [kabir, aarav, pythonSession.id, 5, 'python', 'Explains Python concepts with great examples. Very patient.'],
    [aarav, priya, designSession.id, 5, 'graphic design', 'Clear, practical design feedback. Learned a lot in one session.'],
  ]) {
    await db.query(
      `INSERT INTO reviews (from_user_id, to_user_id, session_id, rating, skill, comment, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [from, to, sessionId, rating, skill, comment, now()]
    );
  }

  await db.query(
    `INSERT INTO progress (user_id, skill, goal, percent, notes, updated_at)
     VALUES ($1, 'graphic design', 'Design a fest poster on my own', 25, 'Finished colour theory basics.', $2)`,
    [aarav, now()]
  );
}

module.exports = { createDb, Db, hashPassword, verifyPassword, hashToken, insertSkills, seedDemoData, now };
