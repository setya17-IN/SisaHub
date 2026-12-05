'use strict';

const express = require('express');
const { randomUUID } = require('crypto');
const { query } = require('../db');
const { ok, created, noContent, paged, parsePagination } = require('../http');
const { validateBody, throwIfInvalid, requireUuidParam } = require('../validate');
const { api } = require('../errors');
const { requireAuth, optionalAuth } = require('../auth');
const { singleFile, assertImageContent, extensionFor } = require('../uploads');
const { uploadObject, deleteObject } = require('../supabase');
const { notify } = require('../notifications');
const {
  MATERIAL_COLUMNS,
  MATERIAL_JOINS,
  materialSummary,
  materialDetail,
} = require('../mappers');

const router = express.Router();

const CONDITIONS = ['baru', 'baik', 'cukup'];
const UNITS = ['kg', 'meter', 'lembar', 'pcs', 'karung', 'batang', 'roll'];
const PRICE_TYPES = ['gratis', 'berbayar'];
const HANDOVER = ['ambil_sendiri', 'antar', 'kesepakatan'];
const REPORT_REASONS = ['prohibited', 'misleading', 'spam', 'inappropriate', 'fraud'];

async function fetchMaterialRow(id) {
  const { rows } = await query(
    `SELECT ${MATERIAL_COLUMNS} ${MATERIAL_JOINS} WHERE m.id = $1`,
    [id]
  );
  return rows[0] || null;
}

async function fetchImages(materialId) {
  const { rows } = await query(
    'SELECT id, image_url, created_at FROM material_images WHERE material_id = $1 ORDER BY created_at ASC',
    [materialId]
  );
  return rows;
}

async function isFavorite(userId, materialId) {
  if (!userId) return null;
  const { rows } = await query(
    'SELECT 1 FROM favorites WHERE user_id = $1 AND material_id = $2',
    [userId, materialId]
  );
  return rows.length > 0;
}

/** Apakah pemanggil punya permintaan accepted/completed atas material ini. */
async function hasAcceptedRequest(userId, materialId) {
  if (!userId) return false;
  const { rows } = await query(
    `SELECT 1 FROM requests WHERE material_id = $1 AND requester_id = $2
       AND status IN ('accepted', 'completed') LIMIT 1`,
    [materialId, userId]
  );
  return rows.length > 0;
}

async function detailResponse(req, res, row, status = 200) {
  const viewer = req.user;
  const isOwnerOrAdmin =
    viewer && (viewer.id === row.owner_id || viewer.role === 'admin');
  const precise =
    isOwnerOrAdmin || (await hasAcceptedRequest(viewer && viewer.id, row.id));
  const images = await fetchImages(row.id);
  const fav = viewer ? await isFavorite(viewer.id, row.id) : null;
  const data = materialDetail(
    { ...row, images },
    { isFavorite: fav, preciseLocation: precise }
  );
  return status === 201 ? created(res, data) : ok(res, data);
}

function assertOwnerOrAdmin(req, row) {
  if (req.user.id !== row.owner_id && req.user.role !== 'admin') {
    throw api.forbidden('Hanya pemilik listing atau admin.');
  }
}

/* ───────────────────────── GET /materials ───────────────────────── */
router.get('/', optionalAuth, async (req, res, next) => {
  try {
    const fields = {};
    const { page, perPage, offset } = parsePagination(req, fields);
    const q = req.query;
    const status = q.status || 'available';
    if (!['available', 'reserved', 'completed'].includes(status)) {
      fields.status = 'Status harus available, reserved, atau completed.';
    }
    if (q.condition && !CONDITIONS.includes(q.condition)) fields.condition = 'Kondisi tidak valid.';
    if (q.price_type && !PRICE_TYPES.includes(q.price_type)) fields.price_type = 'Tipe harga tidak valid.';
    const sort = q.sort || 'newest';
    if (!['newest', 'nearest', 'cheapest', 'popular'].includes(sort)) fields.sort = 'Sort tidak valid.';
    let lat = null;
    let lng = null;
    if (q.lat !== undefined || q.lng !== undefined) {
      lat = Number(q.lat);
      lng = Number(q.lng);
      if (Number.isNaN(lat) || lat < -90 || lat > 90) fields.lat = 'lat harus antara -90 dan 90.';
      if (Number.isNaN(lng) || lng < -180 || lng > 180) fields.lng = 'lng harus antara -180 dan 180.';
    }
    if (sort === 'nearest' && (lat === null || lng === null || Number.isNaN(lat) || Number.isNaN(lng))) {
      fields.sort = 'sort=nearest wajib disertai lat dan lng.';
    }
    if (q.owner_id && !/^[0-9a-f-]{36}$/i.test(q.owner_id)) fields.owner_id = 'owner_id harus UUID.';
    throwIfInvalid(fields);

    const params = [];
    const where = [];
    const push = (v) => {
      params.push(v);
      return `$${params.length}`;
    };
    where.push(`m.status = ${push(status)}`);
    if (q.q) where.push(`m.search_vector @@ plainto_tsquery('indonesian', ${push(q.q)})`);
    if (q.category) where.push(`c.slug = ${push(q.category)}`);
    if (q.condition) where.push(`m.condition = ${push(q.condition)}`);
    if (q.price_type) where.push(`m.price_type = ${push(q.price_type)}`);
    if (q.city) where.push(`m.city ILIKE ${push(q.city)}`);
    if (q.province) where.push(`m.province ILIKE ${push(q.province)}`);
    if (q.owner_id) where.push(`m.owner_id = ${push(q.owner_id)}`);

    let distanceSelect = ', NULL::float AS distance_km';
    if (lat !== null && lng !== null && !Number.isNaN(lat) && !Number.isNaN(lng)) {
      const la = push(lat);
      const ln = push(lng);
      distanceSelect = `, CASE WHEN m.latitude IS NULL OR m.longitude IS NULL THEN NULL
        ELSE 6371 * acos(least(1.0, greatest(-1.0,
          cos(radians(${la})) * cos(radians(m.latitude)) *
          cos(radians(m.longitude) - radians(${ln})) +
          sin(radians(${la})) * sin(radians(m.latitude))))) END AS distance_km`;
    }

    const orderBy =
      sort === 'cheapest'
        ? 'm.price ASC NULLS LAST, m.created_at DESC'
        : sort === 'popular'
          ? 'favorite_count DESC, m.created_at DESC'
          : sort === 'nearest'
            ? 'distance_km ASC NULLS LAST, m.created_at DESC'
            : 'm.created_at DESC';

    const whereSql = `WHERE ${where.join(' AND ')}`;
    const totalRes = await query(
      `SELECT count(*)::int AS total ${MATERIAL_JOINS} ${whereSql}`,
      params
    );
    const limitParam = push(perPage);
    const offsetParam = push(offset);
    const { rows } = await query(
      `SELECT ${MATERIAL_COLUMNS} ${distanceSelect} ${MATERIAL_JOINS} ${whereSql}
        ORDER BY ${orderBy} LIMIT ${limitParam} OFFSET ${offsetParam}`,
      params
    );

    let favSet = null;
    if (req.user && rows.length > 0) {
      const fav = await query(
        'SELECT material_id FROM favorites WHERE user_id = $1 AND material_id = ANY($2::uuid[])',
        [req.user.id, rows.map((r) => r.id)]
      );
      favSet = new Set(fav.rows.map((r) => r.material_id));
    }
    return paged(
      res,
      rows.map((r) =>
        materialSummary(r, { isFavorite: favSet ? favSet.has(r.id) : null })
      ),
      { page, perPage, total: totalRes.rows[0].total }
    );
  } catch (err) {
    return next(err);
  }
});

/* ───────────────────────── POST /materials ───────────────────────── */
const MATERIAL_RULES = {
  title: { type: 'string', minLength: 5, maxLength: 100 },
  description: { type: 'string', minLength: 10, maxLength: 1200 },
  category: { type: 'string' },
  condition: { type: 'string', enum: CONDITIONS },
  quantity_total: { type: 'number', exclusiveMin: 0 },
  unit: { type: 'string', enum: UNITS },
  price_type: { type: 'string', enum: PRICE_TYPES },
  price: { type: 'integer', min: 1, nullable: true },
  handover_method: { type: 'string', enum: HANDOVER },
  city: { type: 'string', maxLength: 100 },
  province: { type: 'string', maxLength: 100 },
  latitude: { type: 'number', min: -90, max: 90, nullable: true },
  longitude: { type: 'number', min: -180, max: 180, nullable: true },
  tags: { type: 'array', maxItems: 5, itemMaxLength: 30 },
  ai_classification_id: { type: 'string', uuid: true, nullable: true },
};
const MATERIAL_REQUIRED = [
  'title', 'description', 'category', 'condition', 'quantity_total',
  'unit', 'price_type', 'city', 'province',
];

router.post('/', requireAuth, async (req, res, next) => {
  try {
    const fields = {};
    const rules = {};
    for (const [k, v] of Object.entries(MATERIAL_RULES)) {
      rules[k] = { ...v, required: MATERIAL_REQUIRED.includes(k) };
    }
    const body = validateBody(req.body, rules, fields);
    if (body.price_type === 'berbayar' && (body.price === undefined || body.price === null)) {
      fields.price = 'Harga wajib diisi bila price_type=berbayar.';
    }
    if (body.price_type === 'gratis' && body.price) {
      fields.price = 'Harga harus kosong bila price_type=gratis.';
    }
    throwIfInvalid(fields);

    const cat = await query('SELECT id FROM categories WHERE slug = $1 AND is_active', [
      body.category,
    ]);
    if (cat.rows.length === 0) {
      throw api.validation({ category: 'Kategori tidak ditemukan atau tidak aktif.' });
    }

    let aiSuggestedId = null;
    let aiConfidence = null;
    let isCorrected = false;
    if (body.ai_classification_id) {
      const ai = await query(
        'SELECT * FROM ai_classifications WHERE id = $1 AND user_id = $2',
        [body.ai_classification_id, req.user.id]
      );
      if (ai.rows.length === 0) {
        throw api.validation({ ai_classification_id: 'Klasifikasi AI tidak ditemukan.' });
      }
      aiSuggestedId = ai.rows[0].top_category_id;
      aiConfidence = ai.rows[0].top_confidence;
      isCorrected = aiSuggestedId !== cat.rows[0].id;
    }

    const { rows } = await query(
      `INSERT INTO materials (
         owner_id, category_id, title, description, condition,
         quantity_available, quantity_total, unit, price_type, price,
         handover_method, city, province, latitude, longitude, tags,
         ai_classification_id, ai_suggested_category_id, ai_confidence, is_corrected
       ) VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       RETURNING id`,
      [
        req.user.id,
        cat.rows[0].id,
        body.title,
        body.description,
        body.condition,
        body.quantity_total,
        body.unit,
        body.price_type,
        body.price_type === 'berbayar' ? body.price : null,
        body.handover_method || null,
        body.city,
        body.province,
        body.latitude ?? null,
        body.longitude ?? null,
        body.tags || [],
        body.ai_classification_id || null,
        aiSuggestedId,
        aiConfidence,
        isCorrected,
      ]
    );
    if (body.ai_classification_id) {
      await query('UPDATE ai_classifications SET material_id = $1 WHERE id = $2', [
        rows[0].id,
        body.ai_classification_id,
      ]);
    }
    const row = await fetchMaterialRow(rows[0].id);
    return detailResponse(req, res, row, 201);
  } catch (err) {
    return next(err);
  }
});

/* ───────────────────── GET /materials/{id} ───────────────────── */
router.get('/:id', optionalAuth, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const row = await fetchMaterialRow(id);
    if (!row) throw api.notFound('Material tidak ditemukan.');
    const viewer = req.user;
    if (
      row.status === 'inactive' &&
      !(viewer && (viewer.id === row.owner_id || viewer.role === 'admin'))
    ) {
      throw api.notFound('Material tidak ditemukan.');
    }
    return detailResponse(req, res, row);
  } catch (err) {
    return next(err);
  }
});

/* ───────────────────── PATCH /materials/{id} ───────────────────── */
router.patch('/:id', requireAuth, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const row = await fetchMaterialRow(id);
    if (!row) throw api.notFound('Material tidak ditemukan.');
    assertOwnerOrAdmin(req, row);

    const fields = {};
    const body = validateBody(req.body, MATERIAL_RULES, fields);
    if (Object.keys(body).length === 0 && Object.keys(fields).length === 0) {
      fields.body = 'Minimal satu field harus diisi.';
    }
    throwIfInvalid(fields);

    const sets = [];
    const params = [];
    const push = (col, v) => {
      params.push(v);
      sets.push(`${col} = $${params.length}`);
    };

    let categoryId = null;
    if (body.category !== undefined) {
      const cat = await query('SELECT id FROM categories WHERE slug = $1', [body.category]);
      if (cat.rows.length === 0) {
        throw api.validation({ category: 'Kategori tidak ditemukan.' });
      }
      categoryId = cat.rows[0].id;
    }

    // Aturan stok kontrak: quantity_total menyesuaikan quantity_available
    // dengan selisih yang sama; tidak boleh di bawah jumlah yang sudah
    // dipesan/diserahkan (total - available).
    let newAvailable = null;
    if (body.quantity_total !== undefined) {
      const committed =
        Number(row.quantity_total) - Number(row.quantity_available);
      if (body.quantity_total < committed) {
        throw api.error(
          422,
          'QUANTITY_BELOW_COMMITTED',
          'quantity_total tidak boleh lebih kecil dari jumlah yang sedang dipesan/diserahkan.',
          { committed }
        );
      }
      newAvailable = Number(row.quantity_available) + (body.quantity_total - Number(row.quantity_total));
    }

    // Konsistensi harga terhadap tipe harga efektif setelah perubahan.
    const effectiveType = body.price_type || row.price_type;
    let effectivePrice = body.price !== undefined ? body.price : row.price;
    if (effectiveType === 'gratis') effectivePrice = null;
    if (effectiveType === 'berbayar' && (effectivePrice === null || effectivePrice === undefined)) {
      throw api.validation({ price: 'Harga wajib diisi bila price_type=berbayar.' });
    }

    if (body.title !== undefined) push('title', body.title);
    if (body.description !== undefined) push('description', body.description);
    if (categoryId) push('category_id', categoryId);
    if (body.condition !== undefined) push('condition', body.condition);
    if (body.quantity_total !== undefined) {
      push('quantity_total', body.quantity_total);
      push('quantity_available', newAvailable);
    }
    if (body.unit !== undefined) push('unit', body.unit);
    if (body.price_type !== undefined) push('price_type', body.price_type);
    if (body.price !== undefined || body.price_type !== undefined) push('price', effectivePrice);
    if (body.handover_method !== undefined) push('handover_method', body.handover_method);
    if (body.city !== undefined) push('city', body.city);
    if (body.province !== undefined) push('province', body.province);
    if (body.latitude !== undefined) push('latitude', body.latitude);
    if (body.longitude !== undefined) push('longitude', body.longitude);
    if (body.tags !== undefined) push('tags', body.tags);

    params.push(id);
    await query(
      `UPDATE materials SET ${sets.join(', ')} WHERE id = $${params.length}`,
      params
    );
    const updated = await fetchMaterialRow(id);
    return detailResponse(req, res, updated);
  } catch (err) {
    return next(err);
  }
});

/* ─────────────── POST /materials/{id}/deactivate ─────────────── */
router.post('/:id/deactivate', requireAuth, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const row = await fetchMaterialRow(id);
    if (!row) throw api.notFound('Material tidak ditemukan.');
    assertOwnerOrAdmin(req, row);
    const active = await query(
      `SELECT count(*)::int AS total FROM requests
        WHERE material_id = $1 AND status IN ('pending', 'accepted')`,
      [id]
    );
    if (active.rows[0].total > 0) {
      throw api.error(
        409,
        'HAS_ACTIVE_REQUESTS',
        'Material masih memiliki permintaan aktif (pending/accepted).'
      );
    }
    await query(
      `UPDATE materials SET status = 'inactive', moderated_by_admin = $1 WHERE id = $2`,
      [req.user.role === 'admin' && req.user.id !== row.owner_id, id]
    );
    const updated = await fetchMaterialRow(id);
    return detailResponse(req, res, updated);
  } catch (err) {
    return next(err);
  }
});

/* ─────────────── POST /materials/{id}/reactivate ─────────────── */
router.post('/:id/reactivate', requireAuth, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const row = await fetchMaterialRow(id);
    if (!row) throw api.notFound('Material tidak ditemukan.');
    assertOwnerOrAdmin(req, row);
    if (row.status !== 'inactive') {
      throw api.error(
        409,
        'INVALID_STATUS_TRANSITION',
        'Hanya listing inactive yang dapat diaktifkan kembali.',
        { from: row.status, to: 'available' }
      );
    }
    if (row.moderated_by_admin && req.user.role !== 'admin') {
      throw api.error(
        403,
        'MODERATED_BY_ADMIN',
        'Listing ini dinonaktifkan oleh admin dan tidak dapat diaktifkan sendiri.'
      );
    }
    let newStatus;
    if (Number(row.quantity_available) > 0) newStatus = 'available';
    else {
      const reuse = await query(
        'SELECT count(*)::int AS total FROM reuse_records WHERE material_id = $1',
        [id]
      );
      newStatus = reuse.rows[0].total > 0 ? 'completed' : 'reserved';
    }
    await query(
      `UPDATE materials SET status = $1, moderated_by_admin = false, moderation_reason = NULL WHERE id = $2`,
      [newStatus, id]
    );
    const updated = await fetchMaterialRow(id);
    return detailResponse(req, res, updated);
  } catch (err) {
    return next(err);
  }
});

/* ─────────────── POST /materials/{id}/images ─────────────── */
router.post(
  '/:id/images',
  requireAuth,
  singleFile('file'),
  async (req, res, next) => {
    try {
      const id = requireUuidParam(req);
      const row = await fetchMaterialRow(id);
      if (!row) throw api.notFound('Material tidak ditemukan.');
      assertOwnerOrAdmin(req, row);
      assertImageContent(req.file);
      const count = await query(
        'SELECT count(*)::int AS total FROM material_images WHERE material_id = $1',
        [id]
      );
      if (count.rows[0].total >= 5) {
        throw api.error(409, 'IMAGE_LIMIT_EXCEEDED', 'Maksimal 5 foto per material.');
      }
      const storagePath = `${id}/${randomUUID()}.${extensionFor(req.file.mimetype)}`;
      const url = await uploadObject(
        'material-images',
        storagePath,
        req.file.buffer,
        req.file.mimetype
      );
      const { rows } = await query(
        `INSERT INTO material_images (material_id, image_url, storage_path)
         VALUES ($1, $2, $3) RETURNING id, image_url, created_at`,
        [id, url, storagePath]
      );
      return created(res, rows[0]);
    } catch (err) {
      return next(err);
    }
  }
);

/* ─────────── DELETE /materials/{id}/images/{image_id} ─────────── */
router.delete('/:id/images/:image_id', requireAuth, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const imageId = requireUuidParam(req, 'image_id');
    const row = await fetchMaterialRow(id);
    if (!row) throw api.notFound('Material tidak ditemukan.');
    assertOwnerOrAdmin(req, row);
    const img = await query(
      'SELECT * FROM material_images WHERE id = $1 AND material_id = $2',
      [imageId, id]
    );
    if (img.rows.length === 0) throw api.notFound('Foto tidak ditemukan.');
    await query('DELETE FROM material_images WHERE id = $1', [imageId]);
    if (img.rows[0].storage_path) {
      await deleteObject('material-images', img.rows[0].storage_path).catch(() => {});
    }
    return noContent(res);
  } catch (err) {
    return next(err);
  }
});

/* ─────────────── PUT/DELETE /materials/{id}/favorite ─────────────── */
router.put('/:id/favorite', requireAuth, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const exists = await query('SELECT id FROM materials WHERE id = $1', [id]);
    if (exists.rows.length === 0) throw api.notFound('Material tidak ditemukan.');
    await query(
      `INSERT INTO favorites (user_id, material_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [req.user.id, id]
    );
    return noContent(res);
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id/favorite', requireAuth, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    await query('DELETE FROM favorites WHERE user_id = $1 AND material_id = $2', [
      req.user.id,
      id,
    ]);
    return noContent(res);
  } catch (err) {
    return next(err);
  }
});

/* ─────────────── POST /materials/{id}/reports ─────────────── */
router.post('/:id/reports', requireAuth, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const exists = await query('SELECT id FROM materials WHERE id = $1', [id]);
    if (exists.rows.length === 0) throw api.notFound('Material tidak ditemukan.');
    const fields = {};
    const body = validateBody(
      req.body,
      {
        reason: { required: true, type: 'string', enum: REPORT_REASONS },
        detail: { type: 'string', maxLength: 1000 },
      },
      fields
    );
    throwIfInvalid(fields);
    try {
      const { rows } = await query(
        `INSERT INTO reports (material_id, reporter_id, reason, detail)
         VALUES ($1, $2, $3, $4) RETURNING id, status`,
        [id, req.user.id, body.reason, body.detail || null]
      );
      return created(res, rows[0]);
    } catch (err) {
      if (err.code === '23505') {
        throw api.error(
          409,
          'ALREADY_REPORTED',
          'Anda sudah melaporkan listing ini dan laporan masih terbuka.'
        );
      }
      throw err;
    }
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
