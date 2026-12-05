'use strict';

const express = require('express');
const { query } = require('../db');
const { ok } = require('../http');
const { api } = require('../errors');
const { requireUuidParam } = require('../validate');
const { num, int } = require('../mappers');

/** GET /profiles/{id} — profil publik dari view public_profiles + statistik. */

const router = express.Router();

router.get('/:id', async (req, res, next) => {
  try {
    const id = requireUuidParam(req);
    const { rows } = await query('SELECT * FROM public_profiles WHERE id = $1', [id]);
    if (rows.length === 0) throw api.notFound('Profil tidak ditemukan.');
    const p = rows[0];

    const rating = await query(
      `SELECT coalesce(avg(rating), 0) AS average, count(*)::int AS count
         FROM reviews WHERE reviewee_id = $1`,
      [id]
    );
    const stats = await query(
      `SELECT
         (SELECT count(*)::int FROM materials
           WHERE owner_id = $1 AND status IN ('available','reserved')) AS active_listings,
         (SELECT count(*)::int FROM reuse_records
           WHERE owner_id = $1 OR requester_id = $1) AS completed_transactions,
         (SELECT coalesce(sum(estimated_weight_kg), 0) FROM reuse_records
           WHERE owner_id = $1) AS shared_weight_kg`,
      [id]
    );

    return ok(res, {
      id: p.id,
      full_name: p.full_name,
      organization_name: p.organization_name ?? null,
      account_type: p.account_type,
      avatar_url: p.avatar_url ?? null,
      bio: p.bio ?? null,
      city: p.city ?? null,
      province: p.province ?? null,
      is_verified: p.is_verified,
      joined_at: p.joined_at,
      rating: {
        average: num(rating.rows[0].average) || 0,
        count: int(rating.rows[0].count) || 0,
      },
      stats: {
        active_listings: stats.rows[0].active_listings,
        completed_transactions: stats.rows[0].completed_transactions,
        shared_weight_kg: num(stats.rows[0].shared_weight_kg) || 0,
      },
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
