'use strict';

const { Pool } = require('pg');
const config = require('./config');
const { api } = require('./errors');

let pool = null;
if (config.databaseUrl) {
  pool = new Pool({
    connectionString: config.databaseUrl,
    // Supabase pooler mensyaratkan SSL; sertifikat pooler tidak selalu
    // terverifikasi rantai lokal, jadi rejectUnauthorized dimatikan khusus
    // bila URL meminta sslmode=require/no-verify.
    ssl: /sslmode=(require|no-verify)/.test(config.databaseUrl)
      ? { rejectUnauthorized: false }
      : undefined,
  });
  pool.on('error', (err) => {
    console.error('[db] pool error:', err.message);
  });
}

async function query(text, params) {
  if (!pool) throw api.dbUnavailable();
  return pool.query(text, params);
}

/** Jalankan fn(client) dalam satu transaksi; rollback bila fn melempar. */
async function withTransaction(fn) {
  if (!pool) throw api.dbUnavailable();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Middleware: endpoint yang butuh database menjawab 503 rapi bila belum dikonfigurasi. */
function requireDb(req, res, next) {
  if (!pool) return next(api.dbUnavailable());
  return next();
}

async function dbStatus() {
  if (!pool) return 'not_configured';
  try {
    await pool.query('SELECT 1');
    return 'connected';
  } catch {
    return 'unreachable';
  }
}

module.exports = { pool, query, withTransaction, requireDb, dbStatus };
