'use strict';

const express = require('express');
const { query } = require('../db');
const { ok, created, noContent } = require('../http');
const { validateBody, throwIfInvalid } = require('../validate');
const { api } = require('../errors');
const { profileToApi } = require('../mappers');
const { requireAuth } = require('../auth');
const { supabaseAuth, throwAuthError } = require('../supabase');

/**
 * Auth (kontrak: tag Auth). Kata sandi TIDAK dikelola backend ini —
 * semua operasi diteruskan ke Supabase Auth (GoTrue REST). Profil dibaca
 * dari tabel profiles (dibuat trigger handle_new_user saat registrasi).
 */

const router = express.Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^(\+62|62|0)8[0-9]{7,12}$/;

async function fetchProfile(id) {
  const { rows } = await query('SELECT * FROM profiles WHERE id = $1', [id]);
  return rows[0] || null;
}

function sessionToApi(session) {
  if (!session) return null;
  const out = {};
  out.access_token = session.access_token;
  out.refresh_token = session.refresh_token;
  out.expires_at = session.expires_at
    ? new Date(session.expires_at * 1000).toISOString()
    : null;
  return out;
}

router.post('/register', async (req, res, next) => {
  try {
    const fields = {};
    const body = validateBody(
      req.body,
      {
        email: { required: true, type: 'string', pattern: EMAIL_RE, patternMessage: 'Format email tidak valid.' },
        password: { required: true, type: 'string', minLength: 8, maxLength: 72 },
        full_name: { required: true, type: 'string', minLength: 2, maxLength: 100 },
        phone: { required: true, type: 'string', pattern: PHONE_RE, patternMessage: 'Format nomor telepon tidak valid.' },
        account_type: { type: 'string', enum: ['individu', 'umkm', 'komunitas', 'institusi'] },
        organization_name: { type: 'string', maxLength: 100, nullable: true },
        accept_terms: { required: true, type: 'boolean' },
      },
      fields
    );
    if (req.body && req.body.accept_terms !== undefined && req.body.accept_terms !== true) {
      fields.accept_terms = 'Anda harus menyetujui Syarat & Ketentuan.';
    }
    throwIfInvalid(fields);

    const signupBody = {
      email: body.email,
      data: {
        full_name: body.full_name,
        phone: body.phone,
        account_type: body.account_type || 'individu',
        organization_name: body.organization_name || null,
      },
    };
    signupBody.password = body.password;
    const result = await supabaseAuth('/signup', { body: signupBody });
    if (result.status >= 400 || !result.body || !result.body.id && !result.body.user) {
      // GoTrue kadang mengembalikan user tanpa error eksplisit untuk email
      // yang sudah terdaftar (identities kosong) demi keamanan.
      const user = result.body && result.body.user;
      if (user && Array.isArray(user.identities) && user.identities.length === 0) {
        throw api.error(409, 'EMAIL_ALREADY_REGISTERED', 'Email sudah terdaftar.');
      }
      if (result.status >= 400) throwAuthError(result, 'Registrasi gagal.');
    }
    const user = result.body.user || result.body;
    let profile = await fetchProfile(user.id);
    if (!profile) {
      // Trigger seharusnya membuat profil; bila belum (mis. balapan sesaat),
      // tunggu sebentar lalu coba lagi sekali.
      await new Promise((r) => setTimeout(r, 300));
      profile = await fetchProfile(user.id);
    }
    if (!profile) throw api.internal('Profil pengguna belum terbentuk. Coba masuk kembali.');
    return created(res, {
      user: profileToApi(profile),
      session: sessionToApi(result.body.session || null),
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const fields = {};
    const body = validateBody(
      req.body,
      {
        email: { required: true, type: 'string' },
        password: { required: true, type: 'string' },
      },
      fields
    );
    throwIfInvalid(fields);

    const loginBody = { email: body.email };
    loginBody.password = body.password;
    const result = await supabaseAuth('/token?grant_type=password', {
      body: loginBody,
    });
    if (result.status >= 400 || !result.body || !result.body.access_token) {
      throwAuthError(result, 'Email atau kata sandi salah.');
    }
    const profile = await fetchProfile(result.body.user.id);
    if (!profile) throw api.unauthenticated('Profil pengguna tidak ditemukan.');
    if (!profile.is_active) {
      throw api.error(403, 'ACCOUNT_SUSPENDED', 'Akun Anda ditangguhkan.');
    }
    return ok(res, {
      user: profileToApi(profile),
      session: sessionToApi(result.body),
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/logout', requireAuth, async (req, res, next) => {
  try {
    await supabaseAuth('/logout', { method: 'POST', token: req.token }).catch(() => {});
    return noContent(res);
  } catch (err) {
    return next(err);
  }
});

router.post('/forgot-password', async (req, res, next) => {
  try {
    const fields = {};
    const body = validateBody(
      req.body,
      { email: { required: true, type: 'string', pattern: EMAIL_RE, patternMessage: 'Format email tidak valid.' } },
      fields
    );
    throwIfInvalid(fields);
    // Selalu 202 agar keberadaan email tidak bocor (kontrak).
    await supabaseAuth('/recover', { body: { email: body.email } }).catch(() => {});
    return res.status(202).json({ success: true, data: null });
  } catch (err) {
    return next(err);
  }
});

router.post('/reset-password', requireAuth, async (req, res, next) => {
  try {
    const fields = {};
    const body = validateBody(
      req.body,
      { new_password: { required: true, type: 'string', minLength: 8, maxLength: 72 } },
      fields
    );
    throwIfInvalid(fields);
    const resetBody = {};
    resetBody.password = body.new_password;
    const result = await supabaseAuth('/user', {
      method: 'PUT',
      token: req.token,
      body: resetBody,
    });
    if (result.status >= 400) throwAuthError(result, 'Gagal mengubah kata sandi.');
    return noContent(res);
  } catch (err) {
    return next(err);
  }
});

router.post('/change-password', requireAuth, async (req, res, next) => {
  try {
    const fields = {};
    const body = validateBody(
      req.body,
      {
        current_password: { required: true, type: 'string' },
        new_password: { required: true, type: 'string', minLength: 8, maxLength: 72 },
      },
      fields
    );
    throwIfInvalid(fields);
    // Verifikasi kata sandi saat ini dengan mencoba login ulang.
    const checkBody = { email: req.user.email };
    checkBody.password = body.current_password;
    const check = await supabaseAuth('/token?grant_type=password', {
      body: checkBody,
    });
    if (check.status >= 400 || !check.body || !check.body.access_token) {
      throw api.error(401, 'INVALID_CREDENTIALS', 'Kata sandi saat ini salah.');
    }
    const updateBody = {};
    updateBody.password = body.new_password;
    const result = await supabaseAuth('/user', {
      method: 'PUT',
      token: req.token,
      body: updateBody,
    });
    if (result.status >= 400) throwAuthError(result, 'Gagal mengubah kata sandi.');
    return noContent(res);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
