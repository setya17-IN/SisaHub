'use strict';

const express = require('express');
const { query } = require('../db');
const { ok, created, noContent } = require('../http');
const { validateBody, throwIfInvalid, requireUuidParam } = require('../validate');
const { api } = require('../errors');
const { requireAuth, optionalAuth, requireAdmin } = require('../auth');
const { categoryToApi } = require('../mappers');

const router = express.Router();

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function slugify(name) {
  return name
    .toLowerCase()
    .replace(/&/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const LIST_SQL = `
  SELECT c.*, (
    SELECT count(*)::int FROM materials m
     WHERE m.category_id = c.id AND m.status <> 'inactive'
  ) AS material_count
    FROM categories c
`;

router.get('/', optionalAuth, async (req, res, next) => {
  try {
    const includeInactive =
      req.query.include_inactive === 'true' && req.user && req.user.role === 'admin';
    const { rows } = await query(
      `${LIST_SQL} ${includeInactive ? '' : 'WHERE c.is_active'} ORDER BY c.name ASC`
    );
    return ok(res, rows.map(categoryToApi));
  } catch (err) {
    return next(err);
  }
});

router.post('/', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const fields = {};
    const body = validateBody(
      req.body,
      {
        name: { required: true, type: 'string', minLength: 2, maxLength: 60 },
        slug: { type: 'string', pattern: SLUG_RE, patternMessage: 'Slug harus huruf kecil, angka, dan strip.' },
        description: { type: 'string', maxLength: 300, nullable: true },
      },
      fields
    );
    throwIfInvalid(fields);
    const slug = body.slug || slugify(body.name);
    try {
      const { rows } = await query(
        `INSERT INTO categories (name, slug, description) VALUES ($1, $2, $3)
         RETURNING *`,
        [body.name, slug, body.description ?? null]
      );
      const full = await query(`${LIST_SQL} WHERE c.id = $1`, [rows[0].id]);
      return created(res, categoryToApi(full.rows[0]));
    } catch (err) {
      if (err.code === '23505') {
        throw api.error(409, 'CATEGORY_NAME_TAKEN', 'Nama atau slug kategori sudah dipakai.');
      }
      throw err;
    }
  } catch (err) {
    return next(err);
  }
});

router.patch('/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const fields = {};
    const body = validateBody(
      req.body,
      {
        name: { type: 'string', minLength: 2, maxLength: 60 },
        slug: { type: 'string', pattern: SLUG_RE, patternMessage: 'Slug harus huruf kecil, angka, dan strip.' },
        description: { type: 'string', maxLength: 300, nullable: true },
        is_active: { type: 'boolean' },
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
    params.push(id);
    try {
      const { rows } = await query(
        `UPDATE categories SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`,
        params
      );
      if (rows.length === 0) throw api.notFound('Kategori tidak ditemukan.');
      const full = await query(`${LIST_SQL} WHERE c.id = $1`, [id]);
      return ok(res, categoryToApi(full.rows[0]));
    } catch (err) {
      if (err.code === '23505') {
        throw api.error(409, 'CATEGORY_NAME_TAKEN', 'Nama atau slug kategori sudah dipakai.');
      }
      throw err;
    }
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    try {
      const { rowCount } = await query('DELETE FROM categories WHERE id = $1', [id]);
      if (rowCount === 0) throw api.notFound('Kategori tidak ditemukan.');
    } catch (err) {
      if (err.code === '23503') {
        throw api.error(
          409,
          'CATEGORY_IN_USE',
          'Kategori masih dipakai material atau kebutuhan; nonaktifkan saja.'
        );
      }
      throw err;
    }
    return noContent(res);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
