'use strict';

const { api } = require('./errors');

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Validator ringkas. rules: { field: { required, type: 'string'|'number'|
 * 'integer'|'boolean'|'array', minLength, maxLength, enum, min, exclusiveMin,
 * max, pattern, uuid, nullable, maxItems, itemMaxLength } }
 * Mengembalikan objek bersih (hanya field yang dikenal & lolos) dan mengisi
 * `fields` (peta pesan per field) yang dipakai pemanggil untuk 422.
 */
function validateBody(body, rules, fields, { partial = false } = {}) {
  const out = {};
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    fields.body = 'Body harus berupa objek JSON.';
    return out;
  }
  for (const key of Object.keys(body)) {
    if (!Object.prototype.hasOwnProperty.call(rules, key)) {
      fields[key] = 'Field tidak dikenal.';
    }
  }
  for (const [field, rule] of Object.entries(rules)) {
    const value = body[field];
    if (value === undefined) {
      if (rule.required && !partial) fields[field] = 'Field wajib diisi.';
      continue;
    }
    if (value === null) {
      if (rule.nullable) out[field] = null;
      else fields[field] = 'Field tidak boleh kosong (null).';
      continue;
    }
    switch (rule.type) {
      case 'string': {
        if (typeof value !== 'string') {
          fields[field] = 'Harus berupa teks.';
          break;
        }
        if (rule.minLength && value.length < rule.minLength)
          fields[field] = `Minimal ${rule.minLength} karakter.`;
        else if (rule.maxLength && value.length > rule.maxLength)
          fields[field] = `Maksimal ${rule.maxLength} karakter.`;
        else if (rule.pattern && !rule.pattern.test(value))
          fields[field] = rule.patternMessage || 'Format tidak valid.';
        else if (rule.uuid && !UUID_RE.test(value))
          fields[field] = 'Harus berupa UUID yang valid.';
        else if (rule.enum && !rule.enum.includes(value))
          fields[field] = `Nilai harus salah satu dari: ${rule.enum.join(', ')}.`;
        else out[field] = value;
        break;
      }
      case 'number':
      case 'integer': {
        if (typeof value !== 'number' || Number.isNaN(value)) {
          fields[field] = 'Harus berupa angka.';
          break;
        }
        if (rule.type === 'integer' && !Number.isInteger(value)) {
          fields[field] = 'Harus berupa bilangan bulat.';
          break;
        }
        if (rule.exclusiveMin !== undefined && !(value > rule.exclusiveMin))
          fields[field] = `Harus lebih dari ${rule.exclusiveMin}.`;
        else if (rule.min !== undefined && value < rule.min)
          fields[field] = `Minimal ${rule.min}.`;
        else if (rule.max !== undefined && value > rule.max)
          fields[field] = `Maksimal ${rule.max}.`;
        else out[field] = value;
        break;
      }
      case 'boolean': {
        if (typeof value !== 'boolean') fields[field] = 'Harus berupa boolean.';
        else out[field] = value;
        break;
      }
      case 'array': {
        if (!Array.isArray(value)) {
          fields[field] = 'Harus berupa array.';
          break;
        }
        if (rule.maxItems && value.length > rule.maxItems) {
          fields[field] = `Maksimal ${rule.maxItems} item.`;
          break;
        }
        if (
          rule.itemMaxLength &&
          value.some((v) => typeof v !== 'string' || v.length > rule.itemMaxLength)
        ) {
          fields[field] = `Setiap item harus teks maksimal ${rule.itemMaxLength} karakter.`;
          break;
        }
        out[field] = value;
        break;
      }
      default:
        out[field] = value;
    }
  }
  return out;
}

function throwIfInvalid(fields) {
  if (Object.keys(fields).length > 0) throw api.validation(fields);
}

function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

/** Validasi parameter path :id (UUID). Bila tidak valid → 404 (kontrak memakai IdPath uuid). */
function requireUuidParam(req, name = 'id') {
  const value = req.params[name];
  if (!isUuid(value)) throw api.notFound();
  return value;
}

module.exports = { validateBody, throwIfInvalid, isUuid, requireUuidParam, UUID_RE };
