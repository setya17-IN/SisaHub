'use strict';

const express = require('express');
const { query } = require('../db');
const { ok, created, paged, parsePagination } = require('../http');
const { validateBody, throwIfInvalid, requireUuidParam } = require('../validate');
const { api } = require('../errors');
const { requireAuth, optionalAuth } = require('../auth');
const { NEED_COLUMNS, NEED_JOINS, needToApi } = require('../mappers');

/** Papan "Dicari" (material_needs). matches_count dihitung, tidak disimpan. */

const router = express.Router();

const UNITS = ['kg', 'meter', 'lembar', 'pcs', 'karung', 'batang', 'roll'];

async function fetchNeed(id) {
  const { rows } = await query(
    `SELECT ${NEED_COLUMNS} ${NEED_JOINS} WHERE n.id = $1`,
    [id]
  );
  return rows[0] || null;
}

async function matchesCount(categoryId) {
  const { rows } = await query(
    `SELECT count(*)::int AS total FROM materials
      WHERE category_id = $1 AND status = 'available'`,
    [categoryId]
  );
  return rows[0].total;
}

async function needResponse(res, row, status = 200) {
  const data = needToApi(row, await matchesCount(row.cat_id));
  return status === 201 ? created(res, data) : ok(res, data);
}

const NEED_RULES = {
  title: { required: true, type: 'string', minLength: 5, maxLength: 100 },
  description: { required: true, type: 'string', maxLength: 1200 },
  category: { required: true, type: 'string' },
  quantity: { required: true, type: 'number', exclusiveMin: 0 },
  unit: { required: true, type: 'string', enum: UNITS },
  city: { required: true, type: 'string' },
  deadline: { type: 'string', pattern: /^\d{4}-\d{2}-\d{2}$/, patternMessage: 'deadline harus format YYYY-MM-DD.', nullable: true },
  urgency: { type: 'string', enum: ['high', 'normal'] },
};

async function resolveCategory(slug) {
  const cat = await query('SELECT id FROM categories WHERE slug = $1 AND is_active', [slug]);
  if (cat.rows.length === 0) {
    throw api.validation({ category: 'Kategori tidak ditemukan atau tidak aktif.' });
  }
  return cat.rows[0].id;
}

router.get('/', optionalAuth, async (req, res, next) => {
  try {
    const fields = {};
    const { page, perPage, offset } = parsePagination(req, fields);
    const q = req.query;
    const status = q.status || 'open';
    if (!['open', 'matched', 'closed'].includes(status)) fields.status = 'Status kebutuhan tidak valid.';
    if (q.urgency && !['high', 'normal'].includes(q.urgency)) fields.urgency = 'Urgency tidak valid.';
    const mine = q.mine === 'true';
    if (mine && !req.user) throw api.unauthenticated('Login diperlukan untuk mine=true.');
    throwIfInvalid(fields);

    const params = [];
    const where = [];
    const push = (v) => {
      params.push(v);
      return `$${params.length}`;
    };
    where.push(`n.status = ${push(status)}`);
    if (mine) where.push(`n.requester_id = ${push(req.user.id)}`);
    if (q.category) where.push(`c.slug = ${push(q.category)}`);
    if (q.urgency) where.push(`n.urgency = ${push(q.urgency)}`);
    if (q.city) where.push(`n.city ILIKE ${push(q.city)}`);
    if (q.q) where.push(`n.search_vector @@ plainto_tsquery('indonesian', ${push(q.q)})`);

    const whereSql = `WHERE ${where.join(' AND ')}`;
    const totalRes = await query(
      `SELECT count(*)::int AS total ${NEED_JOINS} ${whereSql}`,
      params
    );
    params.push(perPage, offset);
    const { rows } = await query(
      `SELECT ${NEED_COLUMNS},
              (SELECT count(*)::int FROM materials m2
                WHERE m2.category_id = n.category_id AND m2.status = 'available') AS matches_count
         ${NEED_JOINS} ${whereSql}
        ORDER BY n.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return paged(res, rows.map((r) => needToApi(r)), {
      page,
      perPage,
      total: totalRes.rows[0].total,
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/', requireAuth, async (req, res, next) => {
  try {
    const fields = {};
    const body = validateBody(req.body, NEED_RULES, fields);
    throwIfInvalid(fields);
    const categoryId = await resolveCategory(body.category);
    const { rows } = await query(
      `INSERT INTO material_needs
         (requester_id, category_id, title, description, quantity, unit, city, deadline, urgency)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [
        req.user.id,
        categoryId,
        body.title,
        body.description,
        body.quantity,
        body.unit,
        body.city,
        body.deadline || null,
        body.urgency || 'normal',
      ]
    );
    const row = await fetchNeed(rows[0].id);
    return needResponse(res, row, 201);
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const row = await fetchNeed(id);
    if (!row) throw api.notFound('Kebutuhan tidak ditemukan.');
    return needResponse(res, row);
  } catch (err) {
    return next(err);
  }
});

router.patch('/:id', requireAuth, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const existing = await query('SELECT * FROM material_needs WHERE id = $1', [id]);
    if (existing.rows.length === 0) throw api.notFound('Kebutuhan tidak ditemukan.');
    if (existing.rows[0].requester_id !== req.user.id) {
      throw api.forbidden('Hanya pemilik kebutuhan yang dapat mengubahnya.');
    }
    const fields = {};
    const body = validateBody(req.body, NEED_RULES, fields);
    throwIfInvalid(fields);
    const categoryId = await resolveCategory(body.category);
    await query(
      `UPDATE material_needs
          SET category_id = $1, title = $2, description = $3, quantity = $4,
              unit = $5, city = $6, deadline = $7, urgency = $8
        WHERE id = $9`,
      [
        categoryId,
        body.title,
        body.description,
        body.quantity,
        body.unit,
        body.city,
        body.deadline || null,
        body.urgency || 'normal',
        id,
      ]
    );
    const row = await fetchNeed(id);
    return needResponse(res, row);
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/close', requireAuth, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const fields = {};
    const body = validateBody(
      req.body || {},
      { reason: { type: 'string', enum: ['matched', 'closed'] } },
      fields
    );
    throwIfInvalid(fields);
    const existing = await query('SELECT * FROM material_needs WHERE id = $1', [id]);
    if (existing.rows.length === 0) throw api.notFound('Kebutuhan tidak ditemukan.');
    if (existing.rows[0].requester_id !== req.user.id) {
      throw api.forbidden('Hanya pemilik kebutuhan yang dapat menutupnya.');
    }
    if (existing.rows[0].status === 'closed') {
      throw api.error(409, 'INVALID_STATUS_TRANSITION', 'Kebutuhan sudah ditutup.', {
        from: 'closed',
        to: body.reason || 'closed',
      });
    }
    const target = body.reason || 'closed';
    await query('UPDATE material_needs SET status = $1 WHERE id = $2', [target, id]);
    const row = await fetchNeed(id);
    return needResponse(res, row);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
