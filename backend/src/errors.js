'use strict';

/**
 * ApiError — error dengan kode sesuai kontrak (components/schemas/ErrorCode)
 * dan status HTTP. Dilempar dari handler, ditangkap error handler terpusat
 * di app.js, lalu dibentuk menjadi envelope error kontrak:
 * { success: false, error: { code, message, details } }
 */
class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const api = {
  unauthenticated: (msg = 'Belum login atau token tidak valid.') =>
    new ApiError(401, 'UNAUTHENTICATED', msg),
  forbidden: (msg = 'Anda tidak berhak melakukan tindakan ini.') =>
    new ApiError(403, 'FORBIDDEN', msg),
  notFound: (msg = 'Data tidak ditemukan.') => new ApiError(404, 'NOT_FOUND', msg),
  validation: (fields, msg = 'Input tidak valid.') =>
    new ApiError(422, 'VALIDATION_ERROR', msg, { fields }),
  error: (status, code, message, details) => new ApiError(status, code, message, details),
  dbUnavailable: () =>
    new ApiError(
      503,
      'INTERNAL_ERROR',
      'Layanan database belum tersedia. Periksa konfigurasi DATABASE_URL.'
    ),
  internal: (msg = 'Terjadi kesalahan pada server.') =>
    new ApiError(500, 'INTERNAL_ERROR', msg),
};

module.exports = { ApiError, api };
