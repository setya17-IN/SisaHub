'use strict';

const jwt = require('jsonwebtoken');
const jwksRsa = require('jwks-rsa');
const config = require('./config');
const { api, ApiError } = require('./errors');

/**
 * Integrasi Supabase:
 * - Verifikasi JWT access token pengguna (JWKS atau HS256 legacy secret).
 * - Proxy Supabase Auth (GoTrue) untuk register/login/logout/pemulihan —
 *   backend ini TIDAK mengelola kata sandi sendiri (rekonsiliasi: auth
 *   dikelola Supabase Auth).
 * - Unggah/hapus objek Supabase Storage untuk foto material & avatar.
 */

let jwksClient = null;
function getJwksClient() {
  if (!jwksClient) {
    jwksClient = jwksRsa({
      jwksUri: `${config.supabaseUrl}/auth/v1/.well-known/jwks.json`,
      cache: true,
      rateLimit: true,
    });
  }
  return jwksClient;
}

/** Verifikasi token; mengembalikan payload (memuat sub = id pengguna). */
async function verifyToken(token) {
  if (config.supabaseJwtSecret) {
    return jwt.verify(token, config.supabaseJwtSecret, { algorithms: ['HS256'] });
  }
  if (config.supabaseUrl) {
    const client = getJwksClient();
    const getKey = (header, callback) => {
      client.getSigningKey(header.kid, (err, key) => {
        if (err) return callback(err);
        callback(null, key.getPublicKey());
      });
    };
    return new Promise((resolve, reject) => {
      jwt.verify(
        token,
        getKey,
        { algorithms: ['RS256', 'ES256', 'HS256'] },
        (err, payload) => (err ? reject(err) : resolve(payload))
      );
    });
  }
  if (config.authDevMode) {
    // MODE DEV (hanya bila AUTH_DEV_MODE=true dan bukan production):
    // token hanya di-decode TANPA verifikasi tanda tangan. Berbahaya bila
    // dipakai di production — semata untuk pengembangan lokal tanpa proyek
    // Supabase. Lihat README.
    console.warn('[auth] AUTH_DEV_MODE aktif: token TIDAK diverifikasi!');
    const payload = jwt.decode(token);
    if (!payload || !payload.sub) throw api.unauthenticated('Token tidak valid.');
    return payload;
  }
  throw api.error(
    503,
    'INTERNAL_ERROR',
    'Verifikasi token belum dikonfigurasi (isi SUPABASE_URL atau SUPABASE_JWT_SECRET).'
  );
}

function authApiKey() {
  return config.supabaseAnonKey || config.supabaseServiceRoleKey;
}

function ensureAuthConfigured() {
  if (!config.supabaseUrl || !authApiKey()) {
    throw api.error(
      503,
      'INTERNAL_ERROR',
      'Layanan autentikasi belum dikonfigurasi (isi SUPABASE_URL dan SUPABASE_ANON_KEY).'
    );
  }
}

/** Panggil Supabase Auth REST API. Mengembalikan { status, body }. */
async function supabaseAuth(path, { method = 'POST', body, token } = {}) {
  ensureAuthConfigured();
  const res = await fetch(`${config.supabaseUrl}/auth/v1${path}`, {
    method,
    headers: {
      apikey: authApiKey(),
      Authorization: `Bearer ${token || authApiKey()}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  return { status: res.status, body: parsed };
}

/** Petakan kegagalan GoTrue ke ApiError kontrak. */
function throwAuthError({ status, body }, fallbackMsg) {
  const raw = (body && (body.msg || body.message || body.error_description)) || '';
  if (/already registered/i.test(raw)) {
    throw api.error(409, 'EMAIL_ALREADY_REGISTERED', 'Email sudah terdaftar.');
  }
  if (/invalid login credentials/i.test(raw)) {
    throw api.error(401, 'INVALID_CREDENTIALS', 'Email atau kata sandi salah.');
  }
  if (status === 429) {
    throw api.error(429, 'RATE_LIMITED', 'Terlalu banyak permintaan. Coba lagi nanti.');
  }
  throw api.error(
    status >= 400 && status < 500 ? status : 502,
    status >= 400 && status < 500 ? 'VALIDATION_ERROR' : 'INTERNAL_ERROR',
    raw || fallbackMsg || 'Layanan autentikasi gagal.'
  );
}

function ensureStorageConfigured() {
  if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
    throw api.error(
      503,
      'INTERNAL_ERROR',
      'Penyimpanan file belum dikonfigurasi (isi SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY).'
    );
  }
}

/** Unggah objek ke bucket Supabase Storage; mengembalikan URL publiknya. */
async function uploadObject(bucket, path, buffer, contentType) {
  ensureStorageConfigured();
  const res = await fetch(
    `${config.supabaseUrl}/storage/v1/object/${bucket}/${path}`,
    {
      method: 'POST',
      headers: {
        apikey: config.supabaseServiceRoleKey,
        Authorization: `Bearer ${config.supabaseServiceRoleKey}`,
        'Content-Type': contentType,
        'x-upsert': 'true',
      },
      body: buffer,
    }
  );
  if (!res.ok) {
    throw api.internal('Gagal mengunggah file ke penyimpanan.');
  }
  return `${config.supabaseUrl}/storage/v1/object/public/${bucket}/${path}`;
}

async function deleteObject(bucket, path) {
  ensureStorageConfigured();
  await fetch(`${config.supabaseUrl}/storage/v1/object/${bucket}`, {
    method: 'DELETE',
    headers: {
      apikey: config.supabaseServiceRoleKey,
      Authorization: `Bearer ${config.supabaseServiceRoleKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ prefixes: [path] }),
  }).catch(() => {});
}

module.exports = {
  verifyToken,
  supabaseAuth,
  throwAuthError,
  uploadObject,
  deleteObject,
  ApiError,
};
