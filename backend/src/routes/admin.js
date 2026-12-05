'use strict';

const express = require('express');
const { query, withTransaction } = require('../db');
const { ok, paged, parsePagination } = require('../http');
const { validateBody, throwIfInvalid, requireUuidParam } = require('../validate');
const { api } = require('../errors');
const { requireAuth, requireAdmin } = require('../auth');
const { int, MATERIAL_COLUMNS, MATERIAL_JOINS, materialDetail } = require('../mappers');

/** Panel admin (kontrak: tag Admin). Semua endpoint di sini admin-only. */

const router = express.Router();
router.use(requireAuth, requireAdmin);

router.get('/stats', async (req, res, next) => {
  try {
    const totals = await query(
      `SELECT
         (SELECT count(*)::int FROM materials) AS total_listings,
         (SELECT count(DISTINCT material_id)::int FROM reports WHERE status = 'open') AS listings_with_open_reports,
         (SELECT count(*)::int FROM reports WHERE status = 'open') AS open_reports,
         (SELECT count(*)::int FROM profiles WHERE created_at >= now() - interval '7 days') AS new_users_7d,
         (SELECT count(*)::int FROM profiles WHERE is_active) AS active_users,
         (SELECT count(*)::int FROM requests WHERE status = 'completed') AS completed_requests`
    );
    const monthly = await query(
      `SELECT to_char(date_trunc('month', created_at), 'YYYY-MM') AS month,
              count(*)::int AS count
         FROM materials
        WHERE created_at >= date_trunc('month', now()) - interval '5 months'
        GROUP BY 1 ORDER BY 1`
    );
    return ok(res, { ...totals.rows[0], monthly_listings: monthly.rows });
  } catch (err) {
    return next(err);
  }
});

const REPORT_SELECT = `
  SELECT rp.*,
         mt.id AS mat_id, mt.title AS mat_title, mt.status AS mat_status,
         pr.id AS rep_id, pr.full_name AS rep_full_name
    FROM reports rp
    JOIN materials mt ON mt.id = rp.material_id
    JOIN profiles pr ON pr.id = rp.reporter_id
`;

function adminReportToApi(r) {
  return {
    id: r.id,
    material: { id: r.mat_id, title: r.mat_title, status: r.mat_status },
    reporter: { id: r.rep_id, full_name: r.rep_full_name },
    reason: r.reason,
    detail: r.detail ?? null,
    status: r.status,
    note: r.note ?? null,
    created_at: r.created_at,
  };
}

router.get('/reports', async (req, res, next) => {
  try {
    const fields = {};
    const { page, perPage, offset } = parsePagination(req, fields);
    const status = req.query.status;
    if (status && !['open', 'reviewed', 'dismissed', 'actioned'].includes(status)) {
      fields.status = 'Status laporan tidak valid.';
    }
    throwIfInvalid(fields);
    const params = [];
    const where = [];
    const push = (v) => {
      params.push(v);
      return `$${params.length}`;
    };
    if (status) where.push(`rp.status = ${push(status)}`);
    if (req.query.q) {
      const p = push(`%${req.query.q}%`);
      where.push(`(mt.title ILIKE ${p} OR pr.full_name ILIKE ${p} OR rp.id::text ILIKE ${p})`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const totalRes = await query(
      `SELECT count(*)::int AS total FROM reports rp
         JOIN materials mt ON mt.id = rp.material_id
         JOIN profiles pr ON pr.id = rp.reporter_id ${whereSql}`,
      params
    );
    params.push(perPage, offset);
    const { rows } = await query(
      `${REPORT_SELECT} ${whereSql} ORDER BY rp.created_at DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return paged(res, rows.map(adminReportToApi), {
      page,
      perPage,
      total: totalRes.rows[0].total,
    });
  } catch (err) {
    return next(err);
  }
});

router.patch('/reports/:id', async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const fields = {};
    const body = validateBody(
      req.body,
      {
        status: { required: true, type: 'string', enum: ['reviewed', 'dismissed', 'actioned'] },
        note: { type: 'string', maxLength: 500 },
        deactivate_material: { type: 'boolean' },
      },
      fields
    );
    throwIfInvalid(fields);
    const updated = await withTransaction(async (client) => {
      const cur = await client.query('SELECT * FROM reports WHERE id = $1', [id]);
      if (cur.rows.length === 0) throw api.notFound('Laporan tidak ditemukan.');
      const { rows } = await client.query(
        `UPDATE reports SET status = $1, note = $2, reviewed_by = $3, reviewed_at = now()
          WHERE id = $4 RETURNING *`,
        [body.status, body.note || null, req.user.id, id]
      );
      if (body.status === 'actioned' && body.deactivate_material) {
        await client.query(
          `UPDATE materials SET status = 'inactive', moderated_by_admin = true,
                  moderation_reason = $1 WHERE id = $2`,
          [body.note || 'Dinonaktifkan admin berdasarkan laporan.', rows[0].material_id]
        );
      }
      return rows[0];
    });
    const full = await query(`${REPORT_SELECT} WHERE rp.id = $1`, [updated.id]);
    return ok(res, adminReportToApi(full.rows[0]));
  } catch (err) {
    return next(err);
  }
});

router.get('/materials', async (req, res, next) => {
  try {
    const fields = {};
    const { page, perPage, offset } = parsePagination(req, fields);
    const status = req.query.status;
    if (status && !['available', 'reserved', 'completed', 'inactive'].includes(status)) {
      fields.status = 'Status material tidak valid.';
    }
    throwIfInvalid(fields);
    const params = [];
    const where = [];
    const push = (v) => {
      params.push(v);
      return `$${params.length}`;
    };
    if (status) where.push(`m.status = ${push(status)}`);
    if (req.query.q) {
      const p = push(`%${req.query.q}%`);
      where.push(`(m.title ILIKE ${p} OR o.full_name ILIKE ${p} OR m.id::text ILIKE ${p})`);
    }
    if (req.query.has_open_reports === 'true') {
      where.push(
        `EXISTS (SELECT 1 FROM reports rp WHERE rp.material_id = m.id AND rp.status = 'open')`
      );
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const base = `FROM materials m JOIN profiles o ON o.id = m.owner_id
                  JOIN categories c ON c.id = m.category_id`;
    const totalRes = await query(`SELECT count(*)::int AS total ${base} ${whereSql}`, params);
    params.push(perPage, offset);
    const { rows } = await query(
      `SELECT m.id, m.title, m.status, m.created_at,
              o.id AS owner_id, o.full_name AS owner_name, c.slug AS category_slug,
              (SELECT count(*)::int FROM reports rp WHERE rp.material_id = m.id AND rp.status = 'open') AS open_reports_count
         ${base} ${whereSql}
        ORDER BY m.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return paged(
      res,
      rows.map((r) => ({
        id: r.id,
        title: r.title,
        owner: { id: r.owner_id, full_name: r.owner_name },
        category: r.category_slug,
        status: r.status,
        open_reports_count: int(r.open_reports_count) || 0,
        created_at: r.created_at,
      })),
      { page, perPage, total: totalRes.rows[0].total }
    );
  } catch (err) {
    return next(err);
  }
});

router.patch('/materials/:id/status', async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const fields = {};
    const body = validateBody(
      req.body,
      {
        status: { required: true, type: 'string', enum: ['available', 'inactive'] },
        reason: { type: 'string', maxLength: 500 },
      },
      fields
    );
    throwIfInvalid(fields);
    const cur = await query('SELECT * FROM materials WHERE id = $1', [id]);
    if (cur.rows.length === 0) throw api.notFound('Material tidak ditemukan.');
    const material = cur.rows[0];
    if (material.status === body.status) {
      throw api.error(
        409,
        'INVALID_STATUS_TRANSITION',
        `Material sudah berstatus ${body.status}.`,
        { from: material.status, to: body.status }
      );
    }
    if (body.status === 'available' && Number(material.quantity_available) <= 0) {
      throw api.error(
        409,
        'INVALID_STATUS_TRANSITION',
        'Material tanpa stok tersedia tidak dapat diaktifkan sebagai available.',
        { from: material.status, to: 'available' }
      );
    }
    await query(
      `UPDATE materials SET status = $1,
              moderated_by_admin = $2, moderation_reason = $3
        WHERE id = $4`,
      [
        body.status,
        body.status === 'inactive',
        body.status === 'inactive' ? body.reason || null : null,
        id,
      ]
    );
    const full = await query(
      `SELECT ${MATERIAL_COLUMNS} ${MATERIAL_JOINS} WHERE m.id = $1`,
      [id]
    );
    const images = await query(
      'SELECT id, image_url, created_at FROM material_images WHERE material_id = $1 ORDER BY created_at ASC',
      [id]
    );
    return ok(
      res,
      materialDetail(
        { ...full.rows[0], images: images.rows },
        { isFavorite: false, preciseLocation: true }
      )
    );
  } catch (err) {
    return next(err);
  }
});

function adminUserToApi(r) {
  return {
    id: r.id,
    full_name: r.full_name,
    email: r.email,
    role: r.role,
    account_type: r.account_type,
    is_active: r.is_active,
    is_verified: r.is_verified,
    listings_count: int(r.listings_count) || 0,
    created_at: r.created_at,
  };
}

router.get('/users', async (req, res, next) => {
  try {
    const fields = {};
    const { page, perPage, offset } = parsePagination(req, fields);
    if (req.query.role && !['user', 'admin'].includes(req.query.role)) {
      fields.role = 'Role tidak valid.';
    }
    throwIfInvalid(fields);
    const params = [];
    const where = [];
    const push = (v) => {
      params.push(v);
      return `$${params.length}`;
    };
    if (req.query.role) where.push(`p.role = ${push(req.query.role)}`);
    if (req.query.is_active !== undefined) where.push(`p.is_active = ${push(req.query.is_active === 'true')}`);
    if (req.query.is_verified !== undefined) where.push(`p.is_verified = ${push(req.query.is_verified === 'true')}`);
    if (req.query.q) {
      const p = push(`%${req.query.q}%`);
      where.push(`(p.full_name ILIKE ${p} OR p.email ILIKE ${p} OR p.id::text ILIKE ${p})`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const totalRes = await query(
      `SELECT count(*)::int AS total FROM profiles p ${whereSql}`,
      params
    );
    params.push(perPage, offset);
    const { rows } = await query(
      `SELECT p.*, (SELECT count(*)::int FROM materials m WHERE m.owner_id = p.id) AS listings_count
         FROM profiles p ${whereSql}
        ORDER BY p.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return paged(res, rows.map(adminUserToApi), {
      page,
      perPage,
      total: totalRes.rows[0].total,
    });
  } catch (err) {
    return next(err);
  }
});

router.patch('/users/:id', async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const fields = {};
    const body = validateBody(
      req.body,
      {
        is_active: { type: 'boolean' },
        is_verified: { type: 'boolean' },
      },
      fields
    );
    if (Object.keys(body).length === 0 && Object.keys(fields).length === 0) {
      fields.body = 'Minimal satu field harus diisi.';
    }
    throwIfInvalid(fields);
    if (id === req.user.id && body.is_active === false) {
      throw api.error(409, 'CANNOT_MODIFY_SELF', 'Admin tidak dapat menangguhkan dirinya sendiri.');
    }
    const sets = [];
    const params = [];
    for (const [k, v] of Object.entries(body)) {
      params.push(v);
      sets.push(`${k} = $${params.length}`);
    }
    params.push(id);
    const { rows } = await query(
      `UPDATE profiles SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`,
      params
    );
    if (rows.length === 0) throw api.notFound('Pengguna tidak ditemukan.');
    const withCount = await query(
      `SELECT p.*, (SELECT count(*)::int FROM materials m WHERE m.owner_id = p.id) AS listings_count
         FROM profiles p WHERE p.id = $1`,
      [id]
    );
    return ok(res, adminUserToApi(withCount.rows[0]));
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
