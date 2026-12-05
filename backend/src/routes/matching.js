'use strict';

const express = require('express');
const { query } = require('../db');
const { ok } = require('../http');
const { api } = require('../errors');
const { requireAuth } = require('../auth');
const {
  MATERIAL_COLUMNS,
  MATERIAL_JOINS,
  materialSummary,
  partySummary,
  needToApi,
} = require('../mappers');
const { scoreMaterialForNeed } = require('../matching');

/** Smart Matching: GET /recommendations dan GET /materials/{id}/potential-seekers. */

const router = express.Router();

function parseLimit(req, def, max = 20) {
  const n = Number.parseInt(req.query.limit, 10);
  if (Number.isNaN(n)) return def;
  return Math.min(max, Math.max(1, n));
}

router.get('/recommendations', requireAuth, async (req, res, next) => {
  try {
    const limit = parseLimit(req, 6);
    let minScore = Number.parseInt(req.query.min_score, 10);
    if (Number.isNaN(minScore)) minScore = 0;

    const user = req.user;
    // Preferensi: kebutuhan terbuka saya + kategori dari favorit & riwayat permintaan.
    const needs = await query(
      `SELECT n.*, c.slug AS cat_slug FROM material_needs n
         JOIN categories c ON c.id = n.category_id
        WHERE n.requester_id = $1 AND n.status = 'open'
        ORDER BY n.created_at DESC`,
      [user.id]
    );
    const prefCats = await query(
      `SELECT DISTINCT category_id FROM (
         SELECT m.category_id FROM favorites f JOIN materials m ON m.id = f.material_id WHERE f.user_id = $1
         UNION
         SELECT m.category_id FROM requests r JOIN materials m ON m.id = r.material_id WHERE r.requester_id = $1
       ) s`,
      [user.id]
    );
    const prefCategoryIds = new Set(prefCats.rows.map((r) => r.category_id));
    for (const n of needs.rows) prefCategoryIds.add(n.category_id);

    const candidates = await query(
      `SELECT ${MATERIAL_COLUMNS}, m.category_id ${MATERIAL_JOINS}
        WHERE m.status = 'available' AND m.owner_id <> $1
        ORDER BY m.created_at DESC LIMIT 200`,
      [user.id]
    );

    const favIds = await query('SELECT material_id FROM favorites WHERE user_id = $1', [user.id]);
    const favSet = new Set(favIds.rows.map((r) => r.material_id));

    const seekerLatLng =
      user.latitude !== null && user.longitude !== null
        ? { latitude: Number(user.latitude), longitude: Number(user.longitude) }
        : null;

    const scored = [];
    for (const mat of candidates.rows) {
      // Nilai terhadap kebutuhan terbaik; tanpa kebutuhan, pakai preferensi kategori.
      let best = null;
      if (needs.rows.length > 0) {
        for (const need of needs.rows) {
          const s = scoreMaterialForNeed(
            mat,
            {
              categoryId: need.category_id,
              quantity: Number(need.quantity),
              title: need.title,
              description: need.description,
              latitude: seekerLatLng ? seekerLatLng.latitude : null,
              longitude: seekerLatLng ? seekerLatLng.longitude : null,
            },
            seekerLatLng
          );
          if (!best || s.score > best.score) best = s;
        }
      } else {
        best = scoreMaterialForNeed(
          mat,
          prefCategoryIds.has(mat.category_id)
            ? {
                categoryId: mat.category_id,
                quantity: null,
                title: '',
                description: '',
                latitude: seekerLatLng ? seekerLatLng.latitude : null,
                longitude: seekerLatLng ? seekerLatLng.longitude : null,
              }
            : null,
          seekerLatLng
        );
        if (!prefCategoryIds.has(mat.category_id)) best.breakdown.category = 0;
      }
      if (best.score >= minScore) {
        scored.push({ mat, ...best });
      }
    }
    scored.sort((a, b) => b.score - a.score);

    return ok(
      res,
      scored.slice(0, limit).map((s) => ({
        material: materialSummary(s.mat, { isFavorite: favSet.has(s.mat.id) }),
        score: s.score,
        breakdown: s.breakdown,
        reasons: s.reasons,
      }))
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/materials/:id/potential-seekers', requireAuth, async (req, res, next) => {
  try {
    const { isUuid } = require('../validate');
    if (!isUuid(req.params.id)) throw api.notFound('Material tidak ditemukan.');
    const limit = parseLimit(req, 5);
    const mat = await query('SELECT * FROM materials WHERE id = $1', [req.params.id]);
    if (mat.rows.length === 0) throw api.notFound('Material tidak ditemukan.');
    const material = mat.rows[0];
    if (material.owner_id !== req.user.id && req.user.role !== 'admin') {
      throw api.forbidden('Hanya pemilik material yang dapat melihat calon pencari.');
    }

    const needs = await query(
      `SELECT ${require('../mappers').NEED_COLUMNS} ${require('../mappers').NEED_JOINS}
        WHERE n.status = 'open' AND n.requester_id <> $1
        ORDER BY n.created_at DESC LIMIT 200`,
      [material.owner_id]
    );

    const ownerLatLng =
      material.latitude !== null && material.longitude !== null
        ? { latitude: Number(material.latitude), longitude: Number(material.longitude) }
        : null;

    const results = [];
    for (const need of needs.rows) {
      const seekerProfile = await query(
        'SELECT latitude, longitude FROM profiles WHERE id = $1',
        [need.req_id]
      );
      const sp = seekerProfile.rows[0] || {};
      const seekerLatLng =
        sp.latitude !== null && sp.latitude !== undefined
          ? { latitude: Number(sp.latitude), longitude: Number(sp.longitude) }
          : null;
      const pseudoMaterial = {
        ...material,
        category_id: material.category_id,
      };
      const s = scoreMaterialForNeed(
        pseudoMaterial,
        {
          categoryId: need.cat_id,
          quantity: Number(need.quantity),
          title: need.title,
          description: need.description,
          latitude: seekerLatLng ? seekerLatLng.latitude : null,
          longitude: seekerLatLng ? seekerLatLng.longitude : null,
        },
        seekerLatLng
      );
      // scoreMaterialForNeed sudah memberi komponen kategori 40 bila
      // kategori material == kategori kebutuhan pencari, 0 bila tidak.
      if (
        need.cat_id === material.category_id &&
        !s.reasons.some((r) => r.startsWith('Kategori'))
      ) {
        s.reasons.unshift('Kategori sesuai kebutuhan pencari');
      }
      const matches = await query(
        `SELECT count(*)::int AS total FROM materials
          WHERE category_id = $1 AND status = 'available'`,
        [need.cat_id]
      );
      results.push({
        user: partySummary(need, 'req'),
        need: needToApi(need, matches.rows[0].total),
        distance_km: s.distanceKm,
        score: Math.max(0, Math.min(100, s.score)),
        breakdown: s.breakdown,
        reasons: s.reasons,
      });
    }
    results.sort((a, b) => b.score - a.score);
    return ok(res, results.slice(0, limit));
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
