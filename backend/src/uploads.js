'use strict';

const multer = require('multer');
const { api } = require('./errors');

/** Unggahan satu file (multipart) untuk avatar, foto material, dan classify. */

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB sesuai kontrak
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter(req, file, cb) {
    if (!ALLOWED_MIME.includes(file.mimetype)) {
      return cb(
        api.error(
          415,
          'UNSUPPORTED_FILE_TYPE',
          'Tipe file harus JPG, PNG, atau WebP.'
        )
      );
    }
    return cb(null, true);
  },
});

/** Middleware factory: upload.single(field) dengan pemetaan error kontrak. */
function singleFile(field) {
  const handler = upload.single(field);
  return (req, res, next) => {
    handler(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return next(
            api.error(413, 'FILE_TOO_LARGE', 'Ukuran file melebihi 5 MB.')
          );
        }
        return next(err);
      }
      return next();
    });
  };
}

/** Verifikasi isi file cocok dengan tipenya (magic bytes), bukan hanya ekstensi/MIME. */
function assertImageContent(file) {
  if (!file) {
    throw api.validation({ file: 'File wajib diunggah.' });
  }
  const b = file.buffer;
  const isJpeg = b.length > 2 && b[0] === 0xff && b[1] === 0xd8;
  const isPng =
    b.length > 7 &&
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  const isWebp =
    b.length > 11 &&
    b.toString('ascii', 0, 4) === 'RIFF' &&
    b.toString('ascii', 8, 12) === 'WEBP';
  const matches =
    (file.mimetype === 'image/jpeg' && isJpeg) ||
    (file.mimetype === 'image/png' && isPng) ||
    (file.mimetype === 'image/webp' && isWebp);
  if (!matches) {
    throw api.error(
      415,
      'UNSUPPORTED_FILE_TYPE',
      'Isi file tidak cocok dengan tipe JPG/PNG/WebP.'
    );
  }
}

function extensionFor(mimetype) {
  if (mimetype === 'image/png') return 'png';
  if (mimetype === 'image/webp') return 'webp';
  return 'jpg';
}

module.exports = { singleFile, assertImageContent, extensionFor, MAX_FILE_SIZE };
