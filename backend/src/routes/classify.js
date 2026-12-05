'use strict';

const express = require('express');
const { query } = require('../db');
const { ok } = require('../http');
const { api } = require('../errors');
const { requireAuth } = require('../auth');
const { singleFile, assertImageContent } = require('../uploads');
const { classifyImagePlaceholder } = require('../classify-placeholder');

/**
 * AI Material Scanner (kontrak: POST /classify pada layanan AI, di sini
 * disajikan dari backend utama di prefix yang sama agar frontend punya satu
 * base URL; GET /health versi AI mengembalikan { status: 'ok' }).
 *
 * PENTING: logika klasifikasinya adalah PLACEHOLDER kata kunci (lihat
 * src/classify-placeholder.js), BUKAN model machine learning sungguhan.
 */

const router = express.Router();

// GET /health versi AI (kontrak aiHealth, { status: 'ok' }) dipasang di
// app.js sebagai GET /api/v1/health karena berada di luar prefix /classify.

router.post('/', requireAuth, singleFile('image'), async (req, res, next) => {
  try {
    assertImageContent(req.file);
    const result = classifyImagePlaceholder({
      filename: req.file.originalname || '',
    });

    // Petakan slug → kategori; hanya kategori aktif yang ditawarkan.
    const cats = await query('SELECT id, slug FROM categories WHERE is_active');
    const bySlug = new Map(cats.rows.map((c) => [c.slug, c]));
    const predictions = result.predictions.filter((p) => bySlug.has(p.category));
    if (predictions.length === 0) {
      throw api.error(
        503,
        'AI_UNAVAILABLE',
        'Layanan AI sedang tidak tersedia. Isi formulir secara manual.'
      );
    }
    const top = predictions[0];
    const inserted = await query(
      `INSERT INTO ai_classifications
         (user_id, image_url, predictions, top_category_id, top_confidence, uncertain, model_version)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [
        req.user.id,
        null,
        JSON.stringify(predictions),
        bySlug.get(top.category).id,
        top.confidence,
        result.uncertain,
        result.model_version,
      ]
    );
    return ok(res, {
      classification_id: inserted.rows[0].id,
      predictions,
      uncertain: result.uncertain,
      model_version: result.model_version,
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
