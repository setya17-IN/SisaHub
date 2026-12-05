'use strict';

/** Helper respons sesuai envelope kontrak: sukses {success,data[,meta]}. */

function ok(res, data, status = 200) {
  return res.status(status).json({ success: true, data });
}

function created(res, data) {
  return ok(res, data, 201);
}

function noContent(res) {
  return res.status(204).send();
}

function paged(res, rows, { page, perPage, total, extraMeta }) {
  const meta = {
    page,
    per_page: perPage,
    total,
    total_pages: Math.max(1, Math.ceil(total / perPage)),
    ...(extraMeta || {}),
  };
  return res.status(200).json({ success: true, data: rows, meta });
}

/**
 * Baca parameter pagination kontrak: page (mulai 1), per_page (default 12,
 * maks 50). Nilai tidak valid → dicatat sebagai error field (422).
 */
function parsePagination(req, fields) {
  let page = Number.parseInt(req.query.page, 10);
  let perPage = Number.parseInt(req.query.per_page, 10);
  if (req.query.page !== undefined && (!Number.isInteger(page) || page < 1)) {
    fields.page = 'page harus bilangan bulat mulai dari 1.';
  }
  if (
    req.query.per_page !== undefined &&
    (!Number.isInteger(perPage) || perPage < 1 || perPage > 50)
  ) {
    fields.per_page = 'per_page harus bilangan bulat antara 1 dan 50.';
  }
  if (!Number.isInteger(page) || page < 1) page = 1;
  if (!Number.isInteger(perPage) || perPage < 1 || perPage > 50) perPage = 12;
  return { page, perPage, offset: (page - 1) * perPage };
}

module.exports = { ok, created, noContent, paged, parsePagination };
