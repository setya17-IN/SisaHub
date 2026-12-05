'use strict';

const express = require('express');
const { query } = require('../db');
const { noContent, paged, parsePagination } = require('../http');
const { throwIfInvalid, requireUuidParam } = require('../validate');
const { api } = require('../errors');
const { requireAuth } = require('../auth');
const { notificationToApi } = require('../mappers');

const router = express.Router();
const TYPES = ['request', 'review', 'match', 'system'];

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const fields = {};
    const { page, perPage, offset } = parsePagination(req, fields);
    const type = req.query.type;
    if (type && !TYPES.includes(type)) fields.type = 'Tipe notifikasi tidak valid.';
    throwIfInvalid(fields);

    const params = [req.user.id];
    let where = 'WHERE user_id = $1';
    if (req.query.unread_only === 'true') where += ' AND NOT is_read';
    if (type) {
      params.push(type);
      where += ` AND type = $${params.length}`;
    }
    const totalRes = await query(
      `SELECT count(*)::int AS total FROM notifications ${where}`,
      params
    );
    const unreadRes = await query(
      'SELECT count(*)::int AS total FROM notifications WHERE user_id = $1 AND NOT is_read',
      [req.user.id]
    );
    params.push(perPage, offset);
    const { rows } = await query(
      `SELECT * FROM notifications ${where} ORDER BY created_at DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return paged(res, rows.map(notificationToApi), {
      page,
      perPage,
      total: totalRes.rows[0].total,
      extraMeta: { unread_count: unreadRes.rows[0].total },
    });
  } catch (err) {
    return next(err);
  }
});

// Daftarkan read-all sebelum /:id/read agar tidak tertukar (pola berbeda,
// tetapi urutan ini membuatnya eksplisit).
router.post('/read-all', requireAuth, async (req, res, next) => {
  try {
    await query('UPDATE notifications SET is_read = true WHERE user_id = $1 AND NOT is_read', [
      req.user.id,
    ]);
    return noContent(res);
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/read', requireAuth, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const { rowCount } = await query(
      'UPDATE notifications SET is_read = true WHERE id = $1 AND user_id = $2',
      [id, req.user.id]
    );
    if (rowCount === 0) throw api.notFound('Notifikasi tidak ditemukan.');
    return noContent(res);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
