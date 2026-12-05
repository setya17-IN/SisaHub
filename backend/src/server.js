'use strict';

const app = require('./app');
const config = require('./config');
const { pool } = require('./db');

const server = app.listen(config.port, () => {
  console.log(`[sisahub-backend] berjalan di http://localhost:${config.port}`);
  console.log(`[sisahub-backend] API v1 di /api/v1, health check di /health`);
  if (!config.databaseUrl) {
    console.warn(
      '[sisahub-backend] DATABASE_URL kosong: endpoint database akan menjawab 503.'
    );
  }
});

async function shutdown(signal) {
  console.log(`[sisahub-backend] menerima ${signal}, menutup server...`);
  server.close(async () => {
    if (pool) await pool.end().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
