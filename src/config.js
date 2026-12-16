'use strict';

/**
 * Central environment configuration.
 *
 * Production defaults are deliberately safe:
 *  - demo data is OFF unless SEED_DEMO=true is set explicitly;
 *  - no CORS origins are allowed (the frontend is same-origin);
 *  - auth tokens expire.
 * Local development keeps the demo experience on by default so a fresh
 * clone still shows a populated app.
 */
function bool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function int(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function loadConfig(overrides = {}) {
  const env = overrides.env || process.env.NODE_ENV || 'development';
  const isProduction = env === 'production';
  const config = {
    env,
    isProduction,
    port: int(process.env.PORT, 3000),
    databaseUrl: process.env.DATABASE_URL || '',
    dbPath: process.env.DB_PATH || 'data/skillswap.db',
    // Demo seeding: on for local dev, OFF in production unless opted in.
    seedDemo: bool(process.env.SEED_DEMO, !isProduction),
    appUrl: (process.env.APP_URL || '').replace(/\/$/, ''),
    corsOrigin: process.env.CORS_ORIGIN || '',
    trustProxy: bool(process.env.TRUST_PROXY, isProduction),
    resendApiKey: process.env.RESEND_API_KEY || '',
    emailFrom: process.env.EMAIL_FROM || 'SkillSwap <onboarding@resend.dev>',
    supportEmail: process.env.SUPPORT_EMAIL || 'support@example.com',
    requireEmailVerification: bool(process.env.REQUIRE_EMAIL_VERIFICATION, false),
    tokenTtlDays: int(process.env.AUTH_TOKEN_TTL_DAYS, 30),
    databaseSsl: process.env.DATABASE_SSL || '',
    rateLimits: {
      // Per IP, fixed window. Auth is tight; connection requests are
      // additionally keyed per user in the route.
      auth: { windowMs: 15 * 60 * 1000, max: int(process.env.RATE_LIMIT_AUTH_MAX, 30) },
      connection: { windowMs: 60 * 60 * 1000, max: int(process.env.RATE_LIMIT_CONNECTION_MAX, 40) },
      report: { windowMs: 60 * 60 * 1000, max: int(process.env.RATE_LIMIT_REPORT_MAX, 20) },
    },
  };
  return { ...config, ...overrides, rateLimits: { ...config.rateLimits, ...(overrides.rateLimits || {}) } };
}

module.exports = { loadConfig };
