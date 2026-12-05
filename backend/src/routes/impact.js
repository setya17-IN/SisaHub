'use strict';

const express = require('express');
const { ok } = require('../http');
const { buildImpact, getAssumptions } = require('../impact');

/** Dampak publik: GET /impact/summary & GET /impact/assumptions. */

const router = express.Router();

router.get('/summary', async (req, res, next) => {
  try {
    let months = Number.parseInt(req.query.months, 10);
    if (Number.isNaN(months) || months < 1 || months > 24) months = 6;
    res.set('Cache-Control', 'public, max-age=300');
    return ok(res, await buildImpact({ months }));
  } catch (err) {
    return next(err);
  }
});

router.get('/assumptions', async (req, res, next) => {
  try {
    return ok(res, await getAssumptions());
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
