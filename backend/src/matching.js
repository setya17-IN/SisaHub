'use strict';

/**
 * Smart Matching (kontrak GET /recommendations & /materials/{id}/potential-seekers).
 * Skor 0–100 yang dapat dijelaskan:
 *   kategori 40, jarak 25, jumlah 20, kata kunci 10, kondisi & kebaruan 5.
 */

function haversineKm(lat1, lng1, lat2, lng2) {
  if ([lat1, lng1, lat2, lng2].some((v) => v === null || v === undefined)) return null;
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Komponen jarak 0–25: ≤1 km penuh, menurun linier hingga 0 pada ≥50 km. */
function distanceScore(distanceKm) {
  if (distanceKm === null) return 0;
  if (distanceKm <= 1) return 25;
  if (distanceKm >= 50) return 0;
  return Math.round(25 * (1 - (distanceKm - 1) / 49));
}

/** Komponen jumlah 0–20: penuh bila stok/kebutuhan terpenuhi, proporsional bila sebagian. */
function quantityScore(available, needed) {
  if (!needed || needed <= 0) return 20;
  if (available >= needed) return 20;
  return Math.round(20 * (available / needed));
}

const STOPWORDS = new Set([
  'dan', 'yang', 'untuk', 'dari', 'dengan', 'atau', 'ini', 'itu', 'ada', 'saya',
  'kami', 'anda', 'material', 'bahan', 'sisa', 'mencari', 'butuh', 'perlu',
]);

function keywords(text) {
  if (!text) return new Set();
  return new Set(
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOPWORDS.has(w))
  );
}

/** Komponen kata kunci 0–10 dari irisan kata kunci kebutuhan ↔ material. */
function keywordScore(needTexts, materialTexts) {
  const needWords = new Set();
  for (const t of needTexts) for (const w of keywords(t)) needWords.add(w);
  if (needWords.size === 0) return 0;
  const matWords = new Set();
  for (const t of materialTexts) for (const w of keywords(t)) matWords.add(w);
  let hits = 0;
  for (const w of needWords) if (matWords.has(w)) hits += 1;
  return Math.min(10, Math.round(10 * (hits / Math.max(3, Math.min(needWords.size, 6)))));
}

/** Komponen kondisi & kebaruan 0–5. */
function conditionRecencyScore(condition, createdAt) {
  let score = condition === 'baru' ? 2 : condition === 'baik' ? 1 : 0;
  const ageDays = (Date.now() - new Date(createdAt).getTime()) / 86400000;
  if (ageDays <= 7) score += 3;
  else if (ageDays <= 30) score += 2;
  else score += 1;
  return Math.min(5, score);
}

/**
 * Skor material terhadap satu kebutuhan/preferensi.
 * preference: { categoryId, categorySlug, quantity, unit, title, description,
 *               latitude, longitude }
 * material: baris material (dengan cat_slug dan koordinat).
 */
function scoreMaterialForNeed(material, preference, seekerLatLng) {
  const breakdown = { category: 0, distance: 0, quantity: 0, keyword: 0, condition_recency: 0 };
  const reasons = [];

  if (preference && material.category_id === preference.categoryId) {
    breakdown.category = 40;
    reasons.push('Kategori sesuai kebutuhan Anda');
  }

  const origin = seekerLatLng || preference;
  const distanceKm =
    origin && material.latitude !== null && material.longitude !== null
      ? haversineKm(
          Number(origin.latitude),
          Number(origin.longitude),
          Number(material.latitude),
          Number(material.longitude)
        )
      : null;
  breakdown.distance = distanceScore(distanceKm);
  if (distanceKm !== null) {
    reasons.push(`Berjarak ${distanceKm.toFixed(1).replace('.', ',')} km`);
  } else {
    reasons.push('Jarak tidak dihitung (koordinat belum tersedia)');
  }

  breakdown.quantity = preference
    ? quantityScore(Number(material.quantity_available), Number(preference.quantity))
    : 20;
  if (preference && Number(material.quantity_available) >= Number(preference.quantity)) {
    reasons.push('Jumlah mencukupi kebutuhan');
  }

  breakdown.keyword = preference
    ? keywordScore(
        [preference.title, preference.description],
        [material.title, material.description, (material.tags || []).join(' ')]
      )
    : 0;

  breakdown.condition_recency = conditionRecencyScore(material.condition, material.created_at);

  const score = Object.values(breakdown).reduce((a, b) => a + b, 0);
  return { score, breakdown, reasons, distanceKm };
}

module.exports = {
  haversineKm,
  distanceScore,
  quantityScore,
  keywordScore,
  conditionRecencyScore,
  scoreMaterialForNeed,
};
