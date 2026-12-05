-- ============================================================================
-- SisaHub — Data awal (seed)
-- Sumber: skema CategorySlug di docs/openapi.yaml: "Enam kategori awal;
-- admin dapat menambah", contoh: kain, kertas-kardus, kayu, plastik, logam,
-- bahan-kerajinan. Nama tampilan mengikuti contoh skema Category
-- ("Kertas & kardus"); nama lain adalah bentuk tampilan wajar dari slug-nya.
-- Deskripsi sengaja dikosongkan (NULL): kontrak tidak menetapkan teks
-- deskripsi kategori, jadi jangan mengarang — isi lewat panel admin.
--
-- Faktor berat (impact_weight_factors) dan faktor emisi CO2e SENGAJA tidak
-- diisi angka: openapi.yaml tidak menyebut nilai kg_per_unit maupun
-- co2e_kg_per_kg satu pun. Selama belum diisi tim, estimated_co2e_kg pada
-- respons dampak bernilai null (sesuai kontrak ImpactSummary). Baris
-- impact_settings (id = 1) tetap dibuat agar endpoint /impact/assumptions
-- punya bentuk respons yang valid (weight_factors kosong, notes kosong).
--
-- Aman dijalankan berulang (idempoten).
-- ============================================================================

BEGIN;

INSERT INTO public.categories (name, slug) VALUES
  ('Kain',            'kain'),
  ('Kertas & kardus', 'kertas-kardus'),
  ('Kayu',            'kayu'),
  ('Plastik',         'plastik'),
  ('Logam',           'logam'),
  ('Bahan kerajinan', 'bahan-kerajinan')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.impact_settings (id, co2e_kg_per_kg, notes)
VALUES (1, NULL, '{}')
ON CONFLICT (id) DO NOTHING;

COMMIT;

-- Contoh (NONAKTIF — jangan hapus tanda komentar tanpa keputusan tim):
-- Mengisi faktor berat setelah tim menyepakati angka, mis.:
-- INSERT INTO public.impact_weight_factors (category_id, unit, kg_per_unit)
-- SELECT id, 'meter', <angka_kg_per_meter_yang_disepakati>
--   FROM public.categories WHERE slug = 'kain'
-- ON CONFLICT (category_id, unit) DO NOTHING;
