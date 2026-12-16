'use strict';

const { loadConfig } = require('./src/config');
const { createApp } = require('./src/app');

async function main() {
  const config = loadConfig();
  const app = await createApp();
  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`SkillSwap running on port ${config.port} (${config.env})`);
    console.log(`Database: ${app.locals.db.type}${config.seedDemo ? ' · demo data enabled' : ''}`);
    if (!config.isProduction && config.seedDemo) {
      console.log('Demo login: aarav@demo.skillswap.app / demo1234 (demo data, local only)');
    }
    if (config.isProduction && !config.resendApiKey) {
      console.warn('WARNING: RESEND_API_KEY is not set — email verification and password reset emails cannot be delivered. See docs/DEPLOYMENT.md.');
    }
    if (config.isProduction && config.dbPath && !config.databaseUrl) {
      console.warn('WARNING: DATABASE_URL is not set — using a local SQLite file, which will NOT persist on ephemeral hosts like Render. Set DATABASE_URL to your Neon Postgres URL.');
    }
  });

  // Graceful shutdown: stop accepting requests, finish in-flight ones,
  // then close the database pool. Hosts send SIGTERM on deploy/restart.
  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, shutting down…`);
    server.close(async () => {
      try { await app.locals.db.close(); } catch { /* already closed */ }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Failed to start SkillSwap:', err);
  process.exit(1);
});
