'use strict';

/**
 * ============================================================================
 * PLACEHOLDER — BUKAN AI / MACHINE LEARNING SUNGGUHAN.
 *
 * Fungsi ini menebak kategori material dari KATA KUNCI pada nama file foto
 * (dan hanya itu). Ini fallback sederhana agar alur POST /classify →
 * classification_id → POST /materials dapat berjalan dan diuji sebelum model
 * ML beneran (layanan FastAPI terpisah per kontrak, tugas A2-24 s.d. A2-26)
 * tersedia. model_version sengaja diberi nama 'placeholder-keyword-v0' agar
 * tidak ada yang mengira ini hasil model.
 *
 * Ganti fungsi ini dengan pemanggilan layanan AI sungguhan nanti; kontrak
 * respons (top-3 kategori + confidence + uncertain) harus dipertahankan.
 * ============================================================================
 */

const KEYWORDS = {
  kain: ['kain', 'perca', 'tekstil', 'katun', 'baju', 'pakaian', 'fabric', 'textile', 'denim', 'batik'],
  'kertas-kardus': ['kertas', 'kardus', 'koran', 'buku', 'paper', 'cardboard', 'box', 'dus'],
  kayu: ['kayu', 'papan', 'triplek', 'balok', 'wood', 'palet', 'pallet'],
  plastik: ['plastik', 'botol', 'ember', 'plastic', 'pet', 'galon'],
  logam: ['logam', 'besi', 'aluminium', 'seng', 'metal', 'baja', 'tembaga'],
  'bahan-kerajinan': ['kerajinan', 'craft', 'manik', 'benang', 'kancing', 'aksesoris', 'hiasan'],
};

const MODEL_VERSION = 'placeholder-keyword-v0';

function classifyImagePlaceholder({ filename }) {
  const text = String(filename).toLowerCase();
  const scores = [];
  for (const [slug, words] of Object.entries(KEYWORDS)) {
    let hits = 0;
    for (const w of words) if (text.includes(w)) hits += 1;
    if (hits > 0) scores.push({ category: slug, hits });
  }
  scores.sort((a, b) => b.hits - a.hits);

  let predictions;
  if (scores.length === 0) {
    // Tidak ada kata kunci cocok: confidence rendah merata → uncertain.
    predictions = Object.keys(KEYWORDS)
      .slice(0, 3)
      .map((category) => ({ category, confidence: 0.2 }));
  } else {
    const total = scores.reduce((a, s) => a + s.hits, 0);
    predictions = scores.slice(0, 3).map((s) => ({
      category: s.category,
      confidence: Math.min(0.95, Math.round((0.35 + 0.6 * (s.hits / total)) * 100) / 100),
    }));
    // Lengkapi menjadi maksimal 3 prediksi dengan confidence kecil.
    for (const slug of Object.keys(KEYWORDS)) {
      if (predictions.length >= 3) break;
      if (!predictions.some((p) => p.category === slug)) {
        predictions.push({ category: slug, confidence: 0.05 });
      }
    }
  }
  predictions.sort((a, b) => b.confidence - a.confidence);
  return {
    predictions,
    uncertain: predictions[0].confidence < 0.6,
    model_version: MODEL_VERSION,
  };
}

module.exports = { classifyImagePlaceholder, MODEL_VERSION };
