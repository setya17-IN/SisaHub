'use strict';

const { query } = require('./db');
const { api } = require('./errors');
const { verifyToken } = require('./supabase');

function extractToken(req) {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : null;
}

async function loadProfile(userId) {
  const { rows } = await query('SELECT * FROM profiles WHERE id = $1', [userId]);
  return rows[0] || null;
}

/**
 * Middleware autentikasi wajib (endpoint dengan security bearerAuth).
 * Token diverifikasi (JWKS/HS256; mode dev hanya decode — lihat supabase.js),
 * lalu profil dimuat dari tabel profiles berdasarkan `sub`.
 * req.user = baris profiles; req.token = token mentah (untuk proxy Auth).
 */
async function requireAuth(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) throw api.unauthenticated();
    let payload;
    try {
      payload = await verifyToken(token);
    } catch (err) {
      if (err && err.status) throw err;
      throw api.unauthenticated('Token tidak valid atau kedaluwarsa.');
    }
    if (!payload || !payload.sub) throw api.unauthenticated();
    const profile = await loadProfile(payload.sub);
    if (!profile) throw api.unauthenticated('Profil pengguna tidak ditemukan.');
    if (!profile.is_active) {
      throw api.error(403, 'ACCOUNT_SUSPENDED', 'Akun Anda ditangguhkan.');
    }
    req.user = profile;
    req.token = token;
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Autentikasi opsional untuk endpoint publik ber-security [{}, {bearerAuth}]:
 * bila token valid, req.user terisi (mis. untuk is_favorite); bila tidak ada
 * atau tidak valid, permintaan tetap dilayani sebagai anonim.
 */
async function optionalAuth(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) return next();
    try {
      const payload = await verifyToken(token);
      if (payload && payload.sub) {
        const profile = await loadProfile(payload.sub);
        if (profile && profile.is_active) {
          req.user = profile;
          req.token = token;
        }
      }
    } catch {
      // Abaikan: layani sebagai anonim.
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

function requireAdmin(req, res, next) {
  if (!req.user) return next(api.unauthenticated());
  if (req.user.role !== 'admin') return next(api.forbidden('Hanya admin.'));
  return next();
}

module.exports = { requireAuth, optionalAuth, requireAdmin, extractToken };
