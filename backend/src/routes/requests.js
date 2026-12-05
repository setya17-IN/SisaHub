'use strict';

const express = require('express');
const { query, withTransaction } = require('../db');
const { ok, created, paged, parsePagination } = require('../http');
const { validateBody, throwIfInvalid, requireUuidParam } = require('../validate');
const { api } = require('../errors');
const { requireAuth } = require('../auth');
const { notify } = require('../notifications');
const {
  REQUEST_COLUMNS,
  REQUEST_JOINS,
  requestSummary,
  allowedActions,
  reviewToApi,
  num,
} = require('../mappers');

const router = express.Router();

async function fetchRequestRow(id, exec = { query }) {
  const { rows } = await exec.query(
    `SELECT ${REQUEST_COLUMNS} ${REQUEST_JOINS} WHERE rq.id = $1`,
    [id]
  );
  return rows[0] || null;
}

function whatsappUrl(phone) {
  if (!phone) return null;
  let digits = String(phone).replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  return `https://wa.me/${digits}`;
}

async function buildDetail(row, viewer) {
  const timelineRes = await query(
    `SELECT from_status, to_status, actor_id, note, created_at
       FROM request_status_logs WHERE request_id = $1 ORDER BY created_at ASC`,
    [row.id]
  );
  const reuseRes = await query(
    'SELECT * FROM reuse_records WHERE request_id = $1',
    [row.id]
  );
  const reviewedRes = await query(
    'SELECT 1 FROM reviews WHERE request_id = $1 AND reviewer_id = $2',
    [row.id, viewer.id]
  );

  const detail = {
    ...requestSummary(row, viewer.id),
    timeline: timelineRes.rows.map((l) => ({
      from_status: l.from_status ?? null,
      to_status: l.to_status,
      actor_id: l.actor_id ?? null,
      note: l.note ?? null,
      created_at: l.created_at,
    })),
    allowed_actions: allowedActions(row, viewer.id, reviewedRes.rows.length > 0),
    contact: null,
    pickup_location: null,
    reuse_record: null,
  };

  if (reuseRes.rows.length > 0) {
    const rr = reuseRes.rows[0];
    detail.reuse_record = {
      id: rr.id,
      confirmed_quantity: num(rr.confirmed_quantity),
      unit: rr.unit,
      estimated_weight_kg: num(rr.estimated_weight_kg),
      confirmation_note: rr.confirmation_note ?? null,
      completed_at: rr.completed_at,
    };
  }

  // Kontak & lokasi presisi hanya setelah accepted (dan tetap di completed).
  if (row.status === 'accepted' || row.status === 'completed') {
    const otherId = viewer.id === row.requester_id ? row.owner_id : row.requester_id;
    const other = await query(
      'SELECT phone, email, show_contact_after_accept FROM profiles WHERE id = $1',
      [otherId]
    );
    if (other.rows.length > 0) {
      const o = other.rows[0];
      detail.contact = o.show_contact_after_accept
        ? {
            shared: true,
            phone: o.phone ?? null,
            email: o.email ?? null,
            whatsapp_url: whatsappUrl(o.phone),
          }
        : { shared: false, phone: null, email: null, whatsapp_url: null };
    }
    if (row.mat_latitude !== null && row.mat_longitude !== null) {
      detail.pickup_location = {
        latitude: Number(row.mat_latitude),
        longitude: Number(row.mat_longitude),
        is_approximate: false,
      };
    }
  }
  return detail;
}

async function detailResponse(req, res, id, status = 200) {
  const row = await fetchRequestRow(id);
  if (!row) throw api.notFound('Permintaan tidak ditemukan.');
  const detail = await buildDetail(row, req.user);
  return status === 201 ? created(res, detail) : ok(res, detail);
}

async function insertLog(client, requestId, fromStatus, toStatus, actorId, note) {
  await client.query(
    `INSERT INTO request_status_logs (request_id, from_status, to_status, actor_id, note)
     VALUES ($1, $2, $3, $4, $5)`,
    [requestId, fromStatus, toStatus, actorId, note || null]
  );
}

/* ─────────────────────── POST /requests ─────────────────────── */
router.post('/', requireAuth, async (req, res, next) => {
  try {
    const fields = {};
    const body = validateBody(
      req.body,
      {
        material_id: { required: true, type: 'string', uuid: true },
        requested_quantity: { required: true, type: 'number', exclusiveMin: 0 },
        message: { required: true, type: 'string', minLength: 10, maxLength: 1000 },
      },
      fields
    );
    throwIfInvalid(fields);

    const requestId = await withTransaction(async (client) => {
      const mat = await client.query(
        'SELECT * FROM materials WHERE id = $1 FOR UPDATE',
        [body.material_id]
      );
      if (mat.rows.length === 0) throw api.notFound('Material tidak ditemukan.');
      const material = mat.rows[0];
      if (material.owner_id === req.user.id) {
        throw api.error(
          403,
          'SELF_REQUEST',
          'Anda tidak dapat meminta material milik sendiri.'
        );
      }
      if (material.status !== 'available') {
        throw api.error(
          409,
          'MATERIAL_NOT_AVAILABLE',
          'Material tidak tersedia untuk diminta.'
        );
      }
      if (body.requested_quantity > Number(material.quantity_available)) {
        throw api.error(409, 'STOCK_EXCEEDED', 'Jumlah melebihi stok tersedia.', {
          quantity_available: Number(material.quantity_available),
        });
      }
      const dup = await client.query(
        `SELECT 1 FROM requests WHERE material_id = $1 AND requester_id = $2 AND status = 'pending'`,
        [body.material_id, req.user.id]
      );
      if (dup.rows.length > 0) {
        throw api.error(
          409,
          'DUPLICATE_REQUEST',
          'Anda sudah memiliki permintaan pending untuk material ini.'
        );
      }
      // Catatan kontrak: stok BELUM berkurang di tahap ini; pengurangan
      // terjadi saat pemilik menerima (respond/accept).
      const inserted = await client.query(
        `INSERT INTO requests (material_id, requester_id, owner_id, requested_quantity, message)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [body.material_id, req.user.id, material.owner_id, body.requested_quantity, body.message]
      );
      const id = inserted.rows[0].id;
      await insertLog(client, id, null, 'pending', req.user.id, null);
      await notify(client, {
        userId: material.owner_id,
        type: 'request',
        title: 'Permintaan material baru',
        body: `${req.user.full_name} meminta "${material.title}".`,
        link: `/permintaan/${id}`,
      });
      return id;
    });

    return detailResponse(req, res, requestId, 201);
  } catch (err) {
    if (err.code === '23505') {
      return next(
        api.error(409, 'DUPLICATE_REQUEST', 'Anda sudah memiliki permintaan pending untuk material ini.')
      );
    }
    return next(err);
  }
});

/* ─────────────────────── GET /requests ─────────────────────── */
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const fields = {};
    const { page, perPage, offset } = parsePagination(req, fields);
    const direction = req.query.direction;
    if (direction && !['incoming', 'outgoing'].includes(direction)) {
      fields.direction = 'direction harus incoming atau outgoing.';
    }
    const status = req.query.status;
    if (
      status &&
      !['pending', 'accepted', 'rejected', 'cancelled', 'completed'].includes(status)
    ) {
      fields.status = 'Status permintaan tidak valid.';
    }
    throwIfInvalid(fields);

    const params = [req.user.id];
    let where = 'WHERE (rq.requester_id = $1 OR rq.owner_id = $1)';
    if (direction === 'incoming') where = 'WHERE rq.owner_id = $1';
    if (direction === 'outgoing') where = 'WHERE rq.requester_id = $1';
    if (status) {
      params.push(status);
      where += ` AND rq.status = $${params.length}`;
    }
    const totalRes = await query(
      `SELECT count(*)::int AS total FROM requests rq ${where}`,
      params
    );
    const pendingRes = await query(
      `SELECT count(*)::int AS total FROM requests
        WHERE owner_id = $1 AND status = 'pending'`,
      [req.user.id]
    );
    params.push(perPage, offset);
    const { rows } = await query(
      `SELECT ${REQUEST_COLUMNS} ${REQUEST_JOINS} ${where}
        ORDER BY rq.created_at DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return paged(
      res,
      rows.map((r) => requestSummary(r, req.user.id)),
      {
        page,
        perPage,
        total: totalRes.rows[0].total,
        extraMeta: { pending_incoming: pendingRes.rows[0].total },
      }
    );
  } catch (err) {
    return next(err);
  }
});

/* ───────────────────── GET /requests/{id} ───────────────────── */
router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const row = await fetchRequestRow(id);
    if (!row) throw api.notFound('Permintaan tidak ditemukan.');
    if (
      req.user.role !== 'admin' &&
      req.user.id !== row.requester_id &&
      req.user.id !== row.owner_id
    ) {
      throw api.forbidden('Permintaan hanya dapat dilihat pihak terkait dan admin.');
    }
    const detail = await buildDetail(row, req.user);
    return ok(res, detail);
  } catch (err) {
    return next(err);
  }
});

/* ───────────────── POST /requests/{id}/respond ───────────────── */
router.post('/:id/respond', requireAuth, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const fields = {};
    const body = validateBody(
      req.body,
      {
        action: { required: true, type: 'string', enum: ['accept', 'reject'] },
        note: { type: 'string', maxLength: 500 },
      },
      fields
    );
    throwIfInvalid(fields);

    await withTransaction(async (client) => {
      const rq = await client.query('SELECT * FROM requests WHERE id = $1 FOR UPDATE', [id]);
      if (rq.rows.length === 0) throw api.notFound('Permintaan tidak ditemukan.');
      const request = rq.rows[0];
      if (request.owner_id !== req.user.id) {
        throw api.forbidden('Hanya pemilik material yang dapat merespons permintaan.');
      }
      const target = body.action === 'accept' ? 'accepted' : 'rejected';
      if (request.status !== 'pending') {
        throw api.error(
          409,
          'INVALID_STATUS_TRANSITION',
          `Permintaan berstatus ${request.status} tidak dapat diubah menjadi ${target}.`,
          { from: request.status, to: target }
        );
      }
      if (body.action === 'accept') {
        const mat = await client.query(
          'SELECT * FROM materials WHERE id = $1 FOR UPDATE',
          [request.material_id]
        );
        const material = mat.rows[0];
        if (Number(request.requested_quantity) > Number(material.quantity_available)) {
          throw api.error(409, 'STOCK_EXCEEDED', 'Stok sudah tidak mencukupi.', {
            quantity_available: Number(material.quantity_available),
          });
        }
        const newAvailable =
          Number(material.quantity_available) - Number(request.requested_quantity);
        await client.query(
          `UPDATE materials SET quantity_available = $1,
                  status = CASE WHEN $1 = 0 THEN 'reserved' ELSE status END
            WHERE id = $2`,
          [newAvailable, material.id]
        );
      }
      await client.query('UPDATE requests SET status = $1 WHERE id = $2', [target, id]);
      await insertLog(client, id, 'pending', target, req.user.id, body.note);
      await notify(client, {
        userId: request.requester_id,
        type: 'request',
        title:
          target === 'accepted'
            ? 'Permintaan Anda diterima'
            : 'Permintaan Anda ditolak',
        body:
          target === 'accepted'
            ? 'Pemilik menerima permintaan Anda. Kontak kini dapat dilihat di detail permintaan.'
            : body.note || 'Pemilik menolak permintaan Anda.',
        link: `/permintaan/${id}`,
      });
    });

    return detailResponse(req, res, id);
  } catch (err) {
    return next(err);
  }
});

/* ───────────────── POST /requests/{id}/cancel ───────────────── */
router.post('/:id/cancel', requireAuth, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const fields = {};
    const body = validateBody(
      req.body || {},
      { note: { type: 'string', maxLength: 500 } },
      fields
    );
    throwIfInvalid(fields);

    await withTransaction(async (client) => {
      const rq = await client.query('SELECT * FROM requests WHERE id = $1 FOR UPDATE', [id]);
      if (rq.rows.length === 0) throw api.notFound('Permintaan tidak ditemukan.');
      const request = rq.rows[0];
      const isRequester = request.requester_id === req.user.id;
      const isOwner = request.owner_id === req.user.id;
      if (!isRequester && !isOwner) {
        throw api.forbidden('Hanya pihak terkait yang dapat membatalkan permintaan.');
      }
      const allowed =
        (request.status === 'pending' && isRequester) ||
        (request.status === 'accepted' && (isRequester || isOwner));
      if (!allowed) {
        throw api.error(
          409,
          'INVALID_STATUS_TRANSITION',
          `Permintaan berstatus ${request.status} tidak dapat dibatalkan oleh Anda.`,
          { from: request.status, to: 'cancelled' }
        );
      }
      if (request.status === 'accepted') {
        // Kembalikan stok yang sudah dikurangi saat accept.
        const mat = await client.query(
          'SELECT * FROM materials WHERE id = $1 FOR UPDATE',
          [request.material_id]
        );
        const material = mat.rows[0];
        const newAvailable =
          Number(material.quantity_available) + Number(request.requested_quantity);
        await client.query(
          `UPDATE materials SET quantity_available = $1,
                  status = CASE WHEN status = 'reserved' AND $1 > 0 THEN 'available' ELSE status END
            WHERE id = $2`,
          [newAvailable, material.id]
        );
      }
      await client.query("UPDATE requests SET status = 'cancelled' WHERE id = $1", [id]);
      await insertLog(client, id, request.status, 'cancelled', req.user.id, body.note);
      await notify(client, {
        userId: isRequester ? request.owner_id : request.requester_id,
        type: 'request',
        title: 'Permintaan dibatalkan',
        body: 'Salah satu pihak membatalkan permintaan.',
        link: `/permintaan/${id}`,
      });
    });

    return detailResponse(req, res, id);
  } catch (err) {
    return next(err);
  }
});

/* ───────────────── POST /requests/{id}/confirm ───────────────── */
router.post('/:id/confirm', requireAuth, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const fields = {};
    const body = validateBody(
      req.body,
      {
        confirmed_quantity: { required: true, type: 'number', exclusiveMin: 0 },
        confirmation_note: { type: 'string', maxLength: 500 },
      },
      fields
    );
    throwIfInvalid(fields);

    await withTransaction(async (client) => {
      const rq = await client.query('SELECT * FROM requests WHERE id = $1 FOR UPDATE', [id]);
      if (rq.rows.length === 0) throw api.notFound('Permintaan tidak ditemukan.');
      const request = rq.rows[0];
      if (request.requester_id !== req.user.id) {
        throw api.forbidden('Hanya pencari yang dapat mengonfirmasi serah-terima.');
      }
      if (request.status !== 'accepted') {
        throw api.error(
          409,
          'INVALID_STATUS_TRANSITION',
          `Permintaan berstatus ${request.status} tidak dapat dikonfirmasi.`,
          { from: request.status, to: 'completed' }
        );
      }
      if (body.confirmed_quantity > Number(request.requested_quantity)) {
        throw api.error(
          422,
          'QUANTITY_EXCEEDS_APPROVED',
          'Jumlah terkonfirmasi melebihi jumlah yang disetujui.',
          { requested_quantity: Number(request.requested_quantity) }
        );
      }
      const mat = await client.query(
        'SELECT * FROM materials WHERE id = $1 FOR UPDATE',
        [request.material_id]
      );
      const material = mat.rows[0];

      // Estimasi berat dari tabel asumsi; satuan kg berarti faktor 1.
      let weightKg = 0;
      if (material.unit === 'kg') {
        weightKg = body.confirmed_quantity;
      } else {
        const factor = await client.query(
          `SELECT kg_per_unit FROM impact_weight_factors
            WHERE category_id = $1 AND unit = $2`,
          [material.category_id, material.unit]
        );
        if (factor.rows.length > 0) {
          weightKg = Number(factor.rows[0].kg_per_unit) * body.confirmed_quantity;
        }
      }

      await client.query(
        `INSERT INTO reuse_records
           (request_id, material_id, owner_id, requester_id, confirmed_quantity,
            unit, estimated_weight_kg, confirmation_note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          id,
          material.id,
          request.owner_id,
          request.requester_id,
          body.confirmed_quantity,
          material.unit,
          weightKg,
          body.confirmation_note || null,
        ]
      );

      // Selisih yang tidak jadi diambil dikembalikan ke stok.
      const returned =
        Number(request.requested_quantity) - body.confirmed_quantity;
      const newAvailable = Number(material.quantity_available) + returned;
      let newStatus = material.status;
      if (newAvailable > 0) {
        newStatus = 'available';
      } else {
        const others = await client.query(
          `SELECT count(*)::int AS total FROM requests
            WHERE material_id = $1 AND id <> $2 AND status IN ('pending', 'accepted')`,
          [material.id, id]
        );
        newStatus = others.rows[0].total > 0 ? 'reserved' : 'completed';
      }
      await client.query(
        'UPDATE materials SET quantity_available = $1, status = $2 WHERE id = $3',
        [newAvailable, newStatus, material.id]
      );

      await client.query("UPDATE requests SET status = 'completed' WHERE id = $1", [id]);
      await insertLog(client, id, 'accepted', 'completed', req.user.id, body.confirmation_note);
      await notify(client, {
        userId: request.owner_id,
        type: 'request',
        title: 'Serah-terima selesai',
        body: 'Pencari telah mengonfirmasi penerimaan material.',
        link: `/permintaan/${id}`,
      });
    });

    return detailResponse(req, res, id);
  } catch (err) {
    return next(err);
  }
});

/* ─────────────── POST /requests/{id}/reviews ─────────────── */
router.post('/:id/reviews', requireAuth, async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const fields = {};
    const body = validateBody(
      req.body,
      {
        rating: { required: true, type: 'integer', min: 1, max: 5 },
        comment: { type: 'string', maxLength: 1000 },
      },
      fields
    );
    throwIfInvalid(fields);

    const rq = await query('SELECT * FROM requests WHERE id = $1', [id]);
    if (rq.rows.length === 0) throw api.notFound('Permintaan tidak ditemukan.');
    const request = rq.rows[0];
    const isParty =
      request.requester_id === req.user.id || request.owner_id === req.user.id;
    if (!isParty) throw api.forbidden('Hanya pihak terkait yang dapat memberi ulasan.');
    if (request.status !== 'completed') {
      throw api.error(
        409,
        'INVALID_STATUS_TRANSITION',
        'Ulasan hanya dapat diberikan setelah permintaan selesai (completed).',
        { from: request.status, to: 'completed' }
      );
    }
    const revieweeId =
      request.requester_id === req.user.id ? request.owner_id : request.requester_id;
    try {
      const inserted = await query(
        `INSERT INTO reviews (request_id, material_id, reviewer_id, reviewee_id, rating, comment)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [id, request.material_id, req.user.id, revieweeId, body.rating, body.comment || null]
      );
      const row = {
        ...inserted.rows[0],
        reviewer_full_name: req.user.full_name,
        reviewer_account_type: req.user.account_type,
      };
      await notify(
        { query },
        {
          userId: revieweeId,
          type: 'review',
          title: 'Ulasan baru untuk Anda',
          body: `${req.user.full_name} memberi rating ${body.rating}/5.`,
          link: `/profil/${revieweeId}`,
        }
      );
      return created(res, reviewToApi(row));
    } catch (err) {
      if (err.code === '23505') {
        throw api.error(409, 'ALREADY_REVIEWED', 'Anda sudah memberi ulasan untuk permintaan ini.');
      }
      throw err;
    }
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
