'use strict';

/**
 * Smoke test TANPA database (DATABASE_URL dikosongkan):
 * - GET /health harus 200.
 * - GET /api/v1/health (kontrak aiHealth) harus 200 { status: 'ok' }.
 * - GET /api/v1/categories (endpoint publik yang butuh DB) harus 503 rapi
 *   dengan envelope error, bukan crash.
 * Jalankan: npm test
 */

process.env.DATABASE_URL = '';
process.env.PORT = '0';

const app = require('../src/app');

async function main() {
  const server = app.listen(0);
  await new Promise((resolve) => server.on('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let failed = false;
  const check = (name, cond, extra) => {
    console.log(`${cond ? 'OK ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
    if (!cond) failed = true;
  };

  const health = await fetch(`${base}/health`);
  const healthBody = await health.json();
  check('GET /health = 200', health.status === 200 && healthBody.status === 'ok');

  const aiHealth = await fetch(`${base}/api/v1/health`);
  const aiHealthBody = await aiHealth.json();
  check(
    'GET /api/v1/health = 200 {status:ok}',
    aiHealth.status === 200 && aiHealthBody.status === 'ok'
  );

  const pub = await fetch(`${base}/api/v1/categories`);
  const pubBody = await pub.json();
  check(
    'GET /api/v1/categories tanpa DB = 503 envelope error',
    pub.status === 503 && pubBody.success === false && !!pubBody.error.code,
    `code=${pubBody.error && pubBody.error.code}`
  );

  const notFound = await fetch(`${base}/tidak-ada`);
  check('404 envelope (di luar /api/v1)', notFound.status === 404);

  server.close();
  if (failed) {
    console.error('Smoke test GAGAL.');
    process.exit(1);
  }
  console.log('Smoke test lulus.');
  process.exit(0);
}

main().catch((err) => {
  console.error('Smoke test error:', err);
  process.exit(1);
});
