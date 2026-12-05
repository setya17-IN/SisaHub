'use strict';

const express = require('express');
const { randomUUID } = require('crypto');
const { query } = require('../db');
const { ok, paged, parsePagination } = require('../http');
const { validateBody, throwIfInvalid } = require('../validate');
const { api } = require('../errors');
const { requireAuth } = require('../auth');
const { singleFile, assertImageContent, extensionFor } = require('../uploads');
const { uploadObject } = require('../supabase');
const {
  profileToApi,
  MATERIAL_COLUMNS,
  MATERIAL_JOINS,
  materialSummary,
  int,
} = require('../mappers');
const { buildImpact } = require('../impact');

/** Profil saya, avatar, dashboard, dampak pribadi, material & favorit saya. */

const router = express.Router();

router.get('/', requireAuth, async (req, res, next) => {
  try {
    return ok(res, profileToApi(req.user));
  } catch (err) {
    return next(err);
  }
});

const FORBIDDEN_PROFILE_FIELDS = ['role', 'is_verified', 'is_active', 'email', 'id'];

router.patch('/', requireAuth, async (req, res, next) => {
  try {
    const fields = {};
    // Kontrak: role/is_verified/is_active yang dikirim → 422.
    for (const f of FORBIDDEN_PROFILE_FIELDS) {
      if (req.body && req.body[f] !== undefined) {
        fields[f] = 'Field ini tidak dapat diubah lewat endpoint ini.';
      }
    }
    const body = validateBody(
      req.body,
      {
        full_name: { type: 'string', minLength: 2, maxLength: 100 },
        phone: { type: 'string', pattern: /^(\+62|62|0)8[0-9]{7,12}$/, patternMessage: 'Format nomor telepon tidak valid.' },
        account_type: { type: 'string', enum: ['individu', 'umkm', 'komunitas', 'institusi'] },
        organization_name: { type: 'string', maxLength: 100, nullable: true },
        bio: { type: 'string', maxLength: 500, nullable: true },
        city: { type: 'string', maxLength: 100 },
        province: { type: 'string', maxLength: 100 },
        latitude: { type: 'number', min: -90, max: 90, nullable: true },
        longitude: { type: 'number', min: -180, max: 180, nullable: true },
        show_contact_after_accept: { type: 'boolean' },
      },
      fields
    );
    if (Object.keys(body).length === 0 && Object.keys(fields).length === 0) {
      fields.body = 'Minimal satu field harus diisi.';
    }
    throwIfInvalid(fields);

    const sets = [];
    const params = [];
    for (const [key, value] of Object.entries(body)) {
      params.push(value);
      sets.push(`${key} = $${params.length}`);
    }
    params.push(req.user.id);
    const { rows } = await query(
      `UPDATE profiles SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`,
      params
    );
    return ok(res, profileToApi(rows[0]));
  } catch (err) {
    return next(err);
  }
});

router.post('/avatar', requireAuth, singleFile('file'), async (req, res, next) => {
  try {
    assertImageContent(req.file);
    const path = `${req.user.id}/${randomUUID()}.${extensionFor(req.file.mimetype)}`;
    const url = await uploadObject('avatars', path, req.file.buffer, req.file.mimetype);
    const { rows } = await query(
      'UPDATE profiles SET avatar_url = $1 WHERE id = $2 RETURNING avatar_url',
      [url, req.user.id]
    );
    return ok(res, { avatar_url: rows[0].avatar_url });
  } catch (err) {
    return next(err);
  }
});

router.get('/materials', requireAuth, async (req, res, next) => {
  try {
    const fields = {};
    const { page, perPage, offset } = parsePagination(req, fields);
    const status = req.query.status;
    if (
      status !== undefined &&
      !['available', 'reserved', 'completed', 'inactive'].includes(status)
    ) {
      fields.status = 'Status material tidak valid.';
    }
    throwIfInvalid(fields);

    const params = [req.user.id];
    let where = 'WHERE m.owner_id = $1';
    if (status) {
      params.push(status);
      where += ` AND m.status = $${params.length}`;
    }
    const totalRes = await query(
      `SELECT count(*)::int AS total FROM materials m ${where}`,
      params
    );
    params.push(perPage, offset);
    const { rows } = await query(
      `SELECT ${MATERIAL_COLUMNS} ${MATERIAL_JOINS} ${where}
        ORDER BY m.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return paged(
      res,
      rows.map((r) => materialSummary(r, { isFavorite: false })),
      { page, perPage, total: totalRes.rows[0].total }
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/favorites', requireAuth, async (req, res, next) => {
  try {
    const fields = {};
    const { page, perPage, offset } = parsePagination(req, fields);
    throwIfInvalid(fields);
    const totalRes = await query(
      'SELECT count(*)::int AS total FROM favorites WHERE user_id = $1',
      [req.user.id]
    );
    const { rows } = await query(
      `SELECT ${MATERIAL_COLUMNS}, f.created_at AS saved_at ${MATERIAL_JOINS}
         JOIN favorites f ON f.material_id = m.id AND f.user_id = $1
        ORDER BY f.created_at DESC LIMIT $2 OFFSET $3`,
      [req.user.id, perPage, offset]
    );
    return paged(
      res,
      rows.map((r) => ({
        saved_at: r.saved_at,
        material: materialSummary(r, { isFavorite: true }),
      })),
      { page, perPage, total: totalRes.rows[0].total }
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/dashboard', requireAuth, async (req, res, next) => {
  try {
    const uid = req.user.id;
    const listings = await query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status IN ('available','reserved'))::int AS active
         FROM materials WHERE owner_id = $1`,
      [uid]
    );
    const requestsAgg = await query(
      `SELECT
         count(*) FILTER (WHERE owner_id = $1)::int AS incoming_total,
         count(*) FILTER (WHERE owner_id = $1 AND status = 'pending')::int AS incoming_pending,
         count(*) FILTER (WHERE requester_id = $1)::int AS outgoing_total,
         count(*) FILTER (WHERE requester_id = $1 AND status IN ('pending','accepted'))::int AS outgoing_active
       FROM requests`,
      [uid]
    );
    const fav = await query(
      'SELECT count(*)::int AS total FROM favorites WHERE user_id = $1',
      [uid]
    );
    const unread = await query(
      'SELECT count(*)::int AS total FROM notifications WHERE user_id = $1 AND NOT is_read',
      [uid]
    );
    const shared = await query(
      `SELECT coalesce(sum(estimated_weight_kg), 0) AS weight,
              count(*)::int AS completed
         FROM reuse_records WHERE owner_id = $1`,
      [uid]
    );
    return ok(res, {
      listings: {
        active: listings.rows[0].active,
        total: listings.rows[0].total,
      },
      requests: {
        incoming_total: requestsAgg.rows[0].incoming_total,
        incoming_pending: requestsAgg.rows[0].incoming_pending,
        outgoing_total: requestsAgg.rows[0].outgoing_total,
        outgoing_active: requestsAgg.rows[0].outgoing_active,
      },
      favorites_count: fav.rows[0].total,
      unread_notifications: unread.rows[0].total,
      shared_weight_kg: Number(shared.rows[0].weight),
      completed_transactions: int(shared.rows[0].completed) || 0,
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/impact', requireAuth, async (req, res, next) => {
  try {
    const data = await buildImpact({ userId: req.user.id, months: 6 });
    return ok(res, data);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
