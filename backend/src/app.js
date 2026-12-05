'use strict';

const express = require('express');
const cors = require('cors');
const config = require('./config');
const { requireDb, dbStatus } = require('./db');
const { ApiError } = require('./errors');

const authRouter = require('./routes/auth');
const meRouter = require('./routes/me');
const profilesRouter = require('./routes/profiles');
const categoriesRouter = require('./routes/categories');
const materialsRouter = require('./routes/materials');
const requestsRouter = require('./routes/requests');
const reviewsRouter = require('./routes/reviews');
const notificationsRouter = require('./routes/notifications');
const needsRouter = require('./routes/needs');
const matchingRouter = require('./routes/matching');
const impactRouter = require('./routes/impact');
const adminRouter = require('./routes/admin');
const classifyRouter = require('./routes/classify');

const app = express();

app.use(
  cors({
    origin: config.frontendOrigin,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);
app.use(express.json({ limit: '1mb' }));

/**
 * Health check server (TAMBAHAN di luar kontrak API):
 * selalu 200 selama proses hidup, termasuk status database.
 */
app.get('/health', async (req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'sisahub-backend',
    database: await dbStatus(),
  });
});

/**
 * Health layanan AI sesuai kontrak (aiHealth): GET /api/v1/health
 * mengembalikan { status: 'ok' } tanpa envelope.
 */
app.get('/api/v1/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

// ─── API v1 sesuai kontrak docs/openapi.yaml (server url .../api/v1) ───
const v1 = express.Router();
v1.use('/auth', requireDb, authRouter);
v1.use('/me', requireDb, meRouter);
v1.use('/profiles', requireDb, profilesRouter);
v1.use('/categories', requireDb, categoriesRouter);
v1.use('/materials', requireDb, materialsRouter);
v1.use('/requests', requireDb, requestsRouter);
v1.use('/', requireDb, reviewsRouter); // /profiles/{id}/reviews, /materials/{id}/reviews
v1.use('/notifications', requireDb, notificationsRouter);
v1.use('/needs', requireDb, needsRouter);
v1.use('/', requireDb, matchingRouter); // /recommendations, /materials/{id}/potential-seekers
v1.use('/impact', requireDb, impactRouter);
v1.use('/admin', requireDb, adminRouter);
v1.use('/classify', requireDb, classifyRouter);
app.use('/api/v1', v1);

// ─── 404 (envelope error kontrak) ───
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: { code: 'NOT_FOUND', message: 'Endpoint tidak ditemukan.' },
  });
});

// ─── Error handler terpusat (envelope error kontrak) ───
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof ApiError) {
    const body = { code: err.code, message: err.message };
    if (err.details) body.details = err.details;
    return res.status(err.status).json({ success: false, error: body });
  }
  // JSON body tidak valid dari body-parser.
  if (err && err.type === 'entity.parse.failed') {
    return res.status(422).json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'Body JSON tidak valid.' },
    });
  }
  // Pelanggaran constraint database yang belum dipetakan handler.
  if (err && err.code && /^23/.test(err.code)) {
    if (err.code === '23505') {
      return res.status(409).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Data duplikat melanggar batasan unik.' },
      });
    }
    if (err.code === '23503' || err.code === '23514') {
      return res.status(422).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Data melanggar batasan database.' },
      });
    }
  }
  console.error('[error]', err);
  return res.status(500).json({
    success: false,
    error: { code: 'INTERNAL_ERROR', message: 'Terjadi kesalahan pada server.' },
  });
});

module.exports = app;
