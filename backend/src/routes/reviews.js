'use strict';

const express = require('express');
const { query } = require('../db');
const { paged, parsePagination } = require('../http');
const { throwIfInvalid, requireUuidParam } = require('../validate');
const { api } = require('../errors');
const { reviewToApi } = require('../mappers');

/** Daftar ulasan publik: per profil dan per material (dengan ringkasan). */

const router = express.Router();

const REVIEW_SELECT = `
  SELECT rv.*, p.full_name AS reviewer_full_name, p.account_type AS reviewer_account_type
    FROM reviews rv
    JOIN profiles p ON p.id = rv.reviewer_id
`;

async function summaryFor(where, params) {
  const { rows } = await query(
    `SELECT coalesce(avg(rating), 0) AS average, count(*)::int AS total FROM reviews rv ${where}`,
    params
  );
  const dist = await query(
    `SELECT rating, count(*)::int AS count FROM reviews rv ${where} GROUP BY rating`,
    params
  );
  const distribution = [5, 4, 3, 2, 1].map((stars) => ({
    stars,
    count: (dist.rows.find((d) => d.rating === stars) || { count: 0 }).count,
  }));
  return {
    average: Number(rows[0].average),
    total: rows[0].total,
    distribution,
  };
}

async function listReviews(req, res, where, params, notFoundCheck) {
  const fields = {};
  const { page, perPage, offset } = parsePagination(req, fields);
  throwIfInvalid(fields);
  if (notFoundCheck) await notFoundCheck();
  const totalRes = await query(
    `SELECT count(*)::int AS total FROM reviews rv ${where}`,
    params
  );
  const { rows } = await query(
    `${REVIEW_SELECT} ${where} ORDER BY rv.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, perPage, offset]
  );
  const summary = await summaryFor(where, params);
  return paged(res, rows.map(reviewToApi), {
    page,
    perPage,
    total: totalRes.rows[0].total,
    extraMeta: { summary },
  });
}

router.get('/profiles/:id/reviews', async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    return await listReviews(req, res, 'WHERE rv.reviewee_id = $1', [id], async () => {
      const p = await query('SELECT 1 FROM profiles WHERE id = $1 AND is_active', [id]);
      if (p.rows.length === 0) throw api.notFound('Profil tidak ditemukan.');
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/materials/:id/reviews', async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    return await listReviews(req, res, 'WHERE rv.material_id = $1', [id], async () => {
      const m = await query('SELECT 1 FROM materials WHERE id = $1', [id]);
      if (m.rows.length === 0) throw api.notFound('Material tidak ditemukan.');
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
