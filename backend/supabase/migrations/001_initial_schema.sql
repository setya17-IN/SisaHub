-- ============================================================================
-- SisaHub — Skema awal database PostgreSQL (Supabase)
-- Migrasi : 001_initial_schema.sql
-- Sumber  : docs/openapi.yaml v1 (repo mikuhime12/SisaHub2, kontrak A2-02)
--           + docs/api-rekonsilasi.md (keputusan A2-02)
-- ----------------------------------------------------------------------------
-- Keputusan penting yang diikuti dari dokumen rekonsiliasi:
--   * Enum memakai nilai PDF: kondisi baru/baik/cukup, harga gratis/berbayar,
--     jenis akun individu/umkm/komunitas/institusi, peran hanya user/admin.
--   * Enum diimplementasikan sebagai CHECK constraint (bukan tipe ENUM
--     PostgreSQL) supaya nilainya mudah diubah lewat migrasi berikutnya.
--   * Kategori memakai slug berstrip (kertas-kardus), pola
--     ^[a-z0-9]+(-[a-z0-9]+)*$ sesuai skema CategorySlug.
--   * Status material hanya available/reserved/completed/inactive;
--     TIDAK ada hard delete material (nonaktifkan saja).
--   * Stok memakai quantity_available + quantity_total (bukan quantity).
--   * Pesan permintaan hanya satu kolom: requests.message.
--   * Tambahan di luar PDF (bagian 3 rekonsiliasi) sudah dimasukkan:
--     categories.slug, profiles.bio, profiles.latitude/longitude,
--     materials.tags (maks 5, ikut search_vector), reports.detail,
--     material_needs.deadline + urgency, tabel asumsi faktor berat/CO2e,
--     dan kolom AI (ai_classification_id, ai_suggested_category_id,
--     ai_confidence, is_corrected).
-- Aturan bisnis yang TIDAK bisa ditegakkan CHECK (transisi status, pengurangan
-- stok, SELF_REQUEST/STOCK_EXCEEDED, dsb.) ditegakkan oleh RPC sesuai kolom
-- x-rpc di openapi.yaml (create_request, respond_request, cancel_request,
-- confirm_request) — RPC tersebut bukan bagian dari migrasi ini.
-- ============================================================================

BEGIN;

-- ───────── Ekstensi ─────────
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ───────── Fungsi umum: updated_at ─────────
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ============================================================================
-- 1. profiles — profil pengguna (skema Profile, RegisterRequest, AdminUser)
--    id mengacu ke auth.users Supabase; baris dibuat oleh trigger registrasi
--    (lihat bagian akhir file). email disalin dari akun auth agar daftar
--    pengguna admin dan ContactInfo dapat membacanya dari satu tabel.
-- ============================================================================
CREATE TABLE public.profiles (
  id                       uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  full_name                text NOT NULL CHECK (char_length(full_name) BETWEEN 2 AND 100),
  email                    text NOT NULL UNIQUE,
  phone                    text CHECK (phone ~ '^(\+62|62|0)8[0-9]{7,12}$'),
  role                     text NOT NULL DEFAULT 'user'
                             CHECK (role IN ('user', 'admin')),
  account_type             text NOT NULL DEFAULT 'individu'
                             CHECK (account_type IN ('individu', 'umkm', 'komunitas', 'institusi')),
  organization_name        text CHECK (char_length(organization_name) <= 100),
  bio                      text CHECK (char_length(bio) <= 500),
  avatar_url               text,
  city                     text CHECK (char_length(city) <= 100),
  province                 text CHECK (char_length(province) <= 100),
  latitude                 numeric(9, 6) CHECK (latitude BETWEEN -90 AND 90),
  longitude                numeric(9, 6) CHECK (longitude BETWEEN -180 AND 180),
  is_verified              boolean NOT NULL DEFAULT false,
  is_active                boolean NOT NULL DEFAULT true,
  show_contact_after_accept boolean NOT NULL DEFAULT true,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX profiles_role_idx       ON public.profiles (role);
CREATE INDEX profiles_is_active_idx  ON public.profiles (is_active);
CREATE INDEX profiles_created_at_idx ON public.profiles (created_at DESC);

CREATE TRIGGER profiles_set_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- View profil publik (dipakai GET /profiles/{id}; kontrak menyebut view
-- public_profiles secara eksplisit: hanya kolom aman, tanpa email/telepon/
-- koordinat presisi).
CREATE VIEW public.public_profiles AS
SELECT
  p.id,
  p.full_name,
  p.organization_name,
  p.account_type,
  p.avatar_url,
  p.bio,
  p.city,
  p.province,
  p.is_verified,
  p.created_at AS joined_at
FROM public.profiles p
WHERE p.is_active;

-- ============================================================================
-- 2. categories — kategori material (skema Category, CategoryInput)
--    name dan slug unik: pelanggaran menjadi 409 CATEGORY_NAME_TAKEN.
--    Penghapusan kategori yang masih dipakai dicegah FK (RESTRICT) pada
--    materials/material_needs → API memetakannya ke 409 CATEGORY_IN_USE.
-- ============================================================================
CREATE TABLE public.categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL UNIQUE CHECK (char_length(name) BETWEEN 2 AND 60),
  slug        text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description text CHECK (char_length(description) <= 300),
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER categories_set_updated_at
  BEFORE UPDATE ON public.categories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 3. ai_classifications — log pemanggilan AI Material Scanner
--    (POST /classify, skema ClassifyResponse). Setiap pemanggilan dicatat;
--    classification_id dikembalikan ke klien. Kolom material_id diisi
--    belakangan (FK ditambahkan setelah tabel materials dibuat) saat listing
--    dibuat dari hasil klasifikasi ini.
--    predictions disimpan apa adanya sebagai jsonb: array maks 3 objek
--    {category: <slug>, confidence: 0..1} terurut menurun.
--    image_url: kontrak tidak menetapkan kolom penyimpanan foto klasifikasi,
--    jadi kolom ini nullable dan boleh dikosongkan (lihat README).
-- ============================================================================
CREATE TABLE public.ai_classifications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  image_url       text,
  predictions     jsonb NOT NULL CHECK (jsonb_typeof(predictions) = 'array'),
  top_category_id uuid REFERENCES public.categories (id) ON DELETE SET NULL,
  top_confidence  numeric(5, 4) CHECK (top_confidence BETWEEN 0 AND 1),
  uncertain       boolean NOT NULL,
  model_version   text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ai_classifications_user_idx      ON public.ai_classifications (user_id);
CREATE INDEX ai_classifications_created_idx   ON public.ai_classifications (created_at DESC);

-- ============================================================================
-- 4. materials — listing material (skema MaterialCreate/MaterialSummary/
--    MaterialDetail). quantity_available awal = quantity_total (diisi API/RPC
--    saat insert; CHECK menjamin 0 <= available <= total).
--    moderated_by_admin menandai listing yang dinonaktifkan admin: pemilik
--    tidak boleh mengaktifkannya sendiri (403 MODERATED_BY_ADMIN).
-- ============================================================================
CREATE TABLE public.materials (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id                  uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  category_id               uuid NOT NULL REFERENCES public.categories (id) ON DELETE RESTRICT,
  title                     text NOT NULL CHECK (char_length(title) BETWEEN 5 AND 100),
  description               text NOT NULL CHECK (char_length(description) BETWEEN 10 AND 1200),
  condition                 text NOT NULL CHECK (condition IN ('baru', 'baik', 'cukup')),
  quantity_available        numeric(12, 2) NOT NULL CHECK (quantity_available >= 0),
  quantity_total            numeric(12, 2) NOT NULL CHECK (quantity_total > 0),
  unit                      text NOT NULL
                              CHECK (unit IN ('kg', 'meter', 'lembar', 'pcs', 'karung', 'batang', 'roll')),
  price_type                text NOT NULL CHECK (price_type IN ('gratis', 'berbayar')),
  price                     bigint CHECK (price IS NULL OR price >= 1),
  handover_method           text CHECK (handover_method IN ('ambil_sendiri', 'antar', 'kesepakatan')),
  city                      text NOT NULL CHECK (char_length(city) <= 100),
  province                  text NOT NULL CHECK (char_length(province) <= 100),
  latitude                  numeric(9, 6) CHECK (latitude BETWEEN -90 AND 90),
  longitude                 numeric(9, 6) CHECK (longitude BETWEEN -180 AND 180),
  tags                      text[] NOT NULL DEFAULT '{}'
                              CHECK (cardinality(tags) <= 5),
  status                    text NOT NULL DEFAULT 'available'
                              CHECK (status IN ('available', 'reserved', 'completed', 'inactive')),
  moderated_by_admin        boolean NOT NULL DEFAULT false,
  moderation_reason         text CHECK (char_length(moderation_reason) <= 500),
  ai_classification_id      uuid REFERENCES public.ai_classifications (id) ON DELETE SET NULL,
  ai_suggested_category_id  uuid REFERENCES public.categories (id) ON DELETE SET NULL,
  ai_confidence             numeric(5, 4) CHECK (ai_confidence BETWEEN 0 AND 1),
  is_corrected              boolean NOT NULL DEFAULT false,
  search_vector             tsvector,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT materials_stock_consistent
    CHECK (quantity_available <= quantity_total),
  CONSTRAINT materials_price_matches_type
    CHECK ((price_type = 'berbayar' AND price IS NOT NULL)
        OR (price_type = 'gratis' AND price IS NULL))
);

-- FK balik ai_classifications → materials (menghindari definisi melingkar).
ALTER TABLE public.ai_classifications
  ADD COLUMN material_id uuid REFERENCES public.materials (id) ON DELETE SET NULL;

CREATE INDEX materials_owner_idx        ON public.materials (owner_id);
CREATE INDEX materials_category_idx     ON public.materials (category_id);
CREATE INDEX materials_status_idx       ON public.materials (status);
CREATE INDEX materials_city_idx         ON public.materials (city);
CREATE INDEX materials_province_idx     ON public.materials (province);
CREATE INDEX materials_created_at_idx   ON public.materials (created_at DESC);
CREATE INDEX materials_search_idx       ON public.materials USING gin (search_vector);
CREATE INDEX ai_classifications_material_idx
  ON public.ai_classifications (material_id);

CREATE TRIGGER materials_set_updated_at
  BEFORE UPDATE ON public.materials
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- search_vector: judul (A), tag (B), deskripsi (C), kota (D) — sesuai
-- deskripsi parameter q pada GET /materials ("judul, deskripsi, tag, kota").
CREATE OR REPLACE FUNCTION public.materials_search_vector_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('indonesian', coalesce(NEW.title, '')), 'A')
    || setweight(to_tsvector('indonesian', array_to_string(NEW.tags, ' ')), 'B')
    || setweight(to_tsvector('indonesian', coalesce(NEW.description, '')), 'C')
    || setweight(to_tsvector('indonesian', coalesce(NEW.city, '')), 'D');
  RETURN NEW;
END;
$$;

CREATE TRIGGER materials_search_vector_trigger
  BEFORE INSERT OR UPDATE OF title, description, tags, city ON public.materials
  FOR EACH ROW EXECUTE FUNCTION public.materials_search_vector_update();

-- ============================================================================
-- 5. material_images — foto listing (skema MaterialImage).
--    Maks 5 foto per material ditegakkan trigger (kontrak POST
--    /materials/{id}/images: "trigger database juga menegakkan batas ini",
--    pelanggaran → 409 IMAGE_LIMIT_EXCEEDED). Foto pertama (terlama) adalah
--    sampul, jadi urutan memakai created_at. File fisik ada di bucket
--    Supabase Storage `material-images`; storage_path dipakai untuk menghapus
--    file dari storage (kontrak tidak menamai kolom ini — lihat README).
-- ============================================================================
CREATE TABLE public.material_images (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  material_id  uuid NOT NULL REFERENCES public.materials (id) ON DELETE CASCADE,
  image_url    text NOT NULL,
  storage_path text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX material_images_material_idx ON public.material_images (material_id, created_at);

CREATE OR REPLACE FUNCTION public.enforce_material_image_limit()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (SELECT count(*) FROM public.material_images WHERE material_id = NEW.material_id) >= 5 THEN
    RAISE EXCEPTION 'IMAGE_LIMIT_EXCEEDED: maksimal 5 foto per material'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER material_images_limit_trigger
  BEFORE INSERT ON public.material_images
  FOR EACH ROW EXECUTE FUNCTION public.enforce_material_image_limit();

-- ============================================================================
-- 6. favorites — favorit pengguna (PUT/DELETE /materials/{id}/favorite,
--    GET /me/favorites). Idempoten lewat PK gabungan. Sesuai rekonsiliasi,
--    TIDAK ada kolom catatan (note di frontend dihapus dari kontrak).
-- ============================================================================
CREATE TABLE public.favorites (
  user_id     uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  material_id uuid NOT NULL REFERENCES public.materials (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, material_id)
);

CREATE INDEX favorites_material_idx ON public.favorites (material_id);

-- ============================================================================
-- 7. requests — permintaan material (skema RequestCreate/RequestSummary).
--    owner_id didenormalisasi dari materials.owner_id agar query arah
--    incoming/outgoing dan RLS sederhana; diisi RPC create_request.
--    CHECK requester <> owner adalah jaring pengaman SELF_REQUEST (403);
--    aturan lengkap (stok, status, duplikat) ditegakkan RPC.
--    Indeks unik parsial: satu permintaan pending per (material, pencari)
--    → pelanggaran dipetakan API ke 409 DUPLICATE_REQUEST.
-- ============================================================================
CREATE TABLE public.requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  material_id        uuid NOT NULL REFERENCES public.materials (id) ON DELETE CASCADE,
  requester_id       uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  owner_id           uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  requested_quantity numeric(12, 2) NOT NULL CHECK (requested_quantity > 0),
  message            text NOT NULL CHECK (char_length(message) BETWEEN 10 AND 1000),
  status             text NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled', 'completed')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT requests_not_self CHECK (requester_id <> owner_id)
);

CREATE UNIQUE INDEX requests_one_pending_per_seeker
  ON public.requests (material_id, requester_id)
  WHERE status = 'pending';

CREATE INDEX requests_material_idx   ON public.requests (material_id);
CREATE INDEX requests_requester_idx  ON public.requests (requester_id, created_at DESC);
CREATE INDEX requests_owner_idx      ON public.requests (owner_id, created_at DESC);
CREATE INDEX requests_status_idx     ON public.requests (status);

CREATE TRIGGER requests_set_updated_at
  BEFORE UPDATE ON public.requests
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 8. request_status_logs — timeline permintaan (skema RequestStatusLog).
--    "Setiap perubahan dicatat di request_status_logs" (deskripsi kontrak).
--    Baris awal: from_status NULL → to_status 'pending'.
-- ============================================================================
CREATE TABLE public.request_status_logs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id  uuid NOT NULL REFERENCES public.requests (id) ON DELETE CASCADE,
  from_status text CHECK (from_status IN ('pending', 'accepted', 'rejected', 'cancelled', 'completed')),
  to_status   text NOT NULL CHECK (to_status IN ('pending', 'accepted', 'rejected', 'cancelled', 'completed')),
  actor_id    uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  note        text CHECK (char_length(note) <= 500),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX request_status_logs_request_idx
  ON public.request_status_logs (request_id, created_at);

-- ============================================================================
-- 9. reuse_records — catatan serah-terima terkonfirmasi (skema ReuseRecord).
--    Dibuat RPC confirm_request, tepat satu per permintaan (UNIQUE).
--    estimated_weight_kg dihitung server dari tabel asumsi (bagian 13).
--    material_id/owner_id/requester_id didenormalisasi untuk agregasi
--    dampak & dashboard tanpa join berlapis.
-- ============================================================================
CREATE TABLE public.reuse_records (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id         uuid NOT NULL UNIQUE REFERENCES public.requests (id) ON DELETE CASCADE,
  material_id        uuid NOT NULL REFERENCES public.materials (id) ON DELETE CASCADE,
  owner_id           uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  requester_id       uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  confirmed_quantity numeric(12, 2) NOT NULL CHECK (confirmed_quantity > 0),
  unit               text NOT NULL
                       CHECK (unit IN ('kg', 'meter', 'lembar', 'pcs', 'karung', 'batang', 'roll')),
  estimated_weight_kg numeric(12, 3) NOT NULL CHECK (estimated_weight_kg >= 0),
  confirmation_note  text CHECK (char_length(confirmation_note) <= 500),
  completed_at       timestamptz NOT NULL DEFAULT now(),
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX reuse_records_owner_idx     ON public.reuse_records (owner_id);
CREATE INDEX reuse_records_requester_idx ON public.reuse_records (requester_id);
CREATE INDEX reuse_records_material_idx  ON public.reuse_records (material_id);
CREATE INDEX reuse_records_completed_idx ON public.reuse_records (completed_at DESC);

-- ============================================================================
-- 10. reviews — ulasan dua arah atas permintaan completed (skema Review).
--     Satu ulasan per pihak per permintaan: UNIQUE (request_id, reviewer_id).
--     Penerima ulasan (reviewee) adalah pihak lawan; material_id nullable
--     mengikuti skema Review di kontrak.
-- ============================================================================
CREATE TABLE public.reviews (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id  uuid NOT NULL REFERENCES public.requests (id) ON DELETE CASCADE,
  material_id uuid REFERENCES public.materials (id) ON DELETE SET NULL,
  reviewer_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  reviewee_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  rating      integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment     text CHECK (char_length(comment) <= 1000),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reviews_one_per_party UNIQUE (request_id, reviewer_id),
  CONSTRAINT reviews_not_self CHECK (reviewer_id <> reviewee_id)
);

CREATE INDEX reviews_reviewee_idx ON public.reviews (reviewee_id, created_at DESC);
CREATE INDEX reviews_material_idx ON public.reviews (material_id);

-- ============================================================================
-- 11. reports — laporan atas listing (skema ReportCreate, AdminReport).
--     Hanya target listing (rekonsiliasi: target user/review dan severity
--     dihapus). Indeks unik parsial meniru aturan "satu laporan open per
--     pengguna per listing" → 409 ALREADY_REPORTED.
--     note/reviewed_by/reviewed_at untuk tindak lanjut admin
--     (PATCH /admin/reports/{id}).
-- ============================================================================
CREATE TABLE public.reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  material_id uuid NOT NULL REFERENCES public.materials (id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  reason      text NOT NULL
                CHECK (reason IN ('prohibited', 'misleading', 'spam', 'inappropriate', 'fraud')),
  detail      text CHECK (char_length(detail) <= 1000),
  status      text NOT NULL DEFAULT 'open'
                CHECK (status IN ('open', 'reviewed', 'dismissed', 'actioned')),
  note        text CHECK (char_length(note) <= 500),
  reviewed_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX reports_one_open_per_user
  ON public.reports (material_id, reporter_id)
  WHERE status = 'open';

CREATE INDEX reports_material_idx ON public.reports (material_id);
CREATE INDEX reports_status_idx   ON public.reports (status, created_at DESC);

CREATE TRIGGER reports_set_updated_at
  BEFORE UPDATE ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 12. notifications — notifikasi pengguna (skema Notification).
--     Ditulis oleh sistem/RPC (mis. permintaan baru, ulasan, kecocokan);
--     pengguna hanya membaca dan menandai sudah dibaca. Field mengikuti
--     kontrak hasil rekonsiliasi: body (bukan description), is_read, link.
-- ============================================================================
CREATE TABLE public.notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  type       text NOT NULL CHECK (type IN ('request', 'review', 'match', 'system')),
  title      text NOT NULL,
  body       text,
  link       text,
  is_read    boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX notifications_user_idx
  ON public.notifications (user_id, created_at DESC);
CREATE INDEX notifications_unread_idx
  ON public.notifications (user_id) WHERE NOT is_read;

-- ============================================================================
-- 13. material_needs — papan "Dicari" (skema NeedInput/Need).
--     deadline + urgency adalah tambahan di luar PDF (rekonsiliasi bagian 3).
--     matches_count TIDAK disimpan: dihitung dari listing available yang
--     cocok (Smart Matching). search_vector untuk parameter q pada
--     GET /needs, mengikuti pola pencarian materials.
-- ============================================================================
CREATE TABLE public.material_needs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES public.categories (id) ON DELETE RESTRICT,
  title       text NOT NULL CHECK (char_length(title) BETWEEN 5 AND 100),
  description text NOT NULL CHECK (char_length(description) <= 1200),
  quantity    numeric(12, 2) NOT NULL CHECK (quantity > 0),
  unit        text NOT NULL
                CHECK (unit IN ('kg', 'meter', 'lembar', 'pcs', 'karung', 'batang', 'roll')),
  city        text NOT NULL,
  deadline    date,
  urgency     text NOT NULL DEFAULT 'normal' CHECK (urgency IN ('high', 'normal')),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'matched', 'closed')),
  search_vector tsvector,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX material_needs_requester_idx ON public.material_needs (requester_id);
CREATE INDEX material_needs_category_idx  ON public.material_needs (category_id);
CREATE INDEX material_needs_status_idx    ON public.material_needs (status, created_at DESC);
CREATE INDEX material_needs_city_idx      ON public.material_needs (city);
CREATE INDEX material_needs_search_idx    ON public.material_needs USING gin (search_vector);

CREATE TRIGGER material_needs_set_updated_at
  BEFORE UPDATE ON public.material_needs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.material_needs_search_vector_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('indonesian', coalesce(NEW.title, '')), 'A')
    || setweight(to_tsvector('indonesian', coalesce(NEW.description, '')), 'C')
    || setweight(to_tsvector('indonesian', coalesce(NEW.city, '')), 'D');
  RETURN NEW;
END;
$$;

CREATE TRIGGER material_needs_search_vector_trigger
  BEFORE INSERT OR UPDATE OF title, description, city ON public.material_needs
  FOR EACH ROW EXECUTE FUNCTION public.material_needs_search_vector_update();

-- ============================================================================
-- 14. Tabel asumsi dampak (skema ImpactAssumptions).
--     impact_weight_factors: faktor berat kg per 1 satuan, per kategori —
--     dipakai menghitung estimated_weight_kg pada reuse_records dan
--     estimated_co2e_kg = berat x co2e_kg_per_kg.
--     impact_settings: satu baris (id = 1) untuk faktor emisi global dan
--     catatan metodologi (notes adalah array teks, sesuai kontrak).
--     Nilai faktor TIDAK diisi migrasi ini: kontrak tidak menyebut angka,
--     tim mengisinya lewat seed/admin (lihat README).
-- ============================================================================
CREATE TABLE public.impact_weight_factors (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES public.categories (id) ON DELETE CASCADE,
  unit        text NOT NULL
                CHECK (unit IN ('kg', 'meter', 'lembar', 'pcs', 'karung', 'batang', 'roll')),
  kg_per_unit numeric(12, 4) NOT NULL CHECK (kg_per_unit >= 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT impact_weight_factors_unique UNIQUE (category_id, unit)
);

CREATE TRIGGER impact_weight_factors_set_updated_at
  BEFORE UPDATE ON public.impact_weight_factors
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.impact_settings (
  id              integer PRIMARY KEY CHECK (id = 1),
  co2e_kg_per_kg  numeric(12, 6) CHECK (co2e_kg_per_kg IS NULL OR co2e_kg_per_kg >= 0),
  notes           text[] NOT NULL DEFAULT '{}',
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER impact_settings_set_updated_at
  BEFORE UPDATE ON public.impact_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 15. Trigger registrasi Supabase Auth → profiles.
--     Kontrak POST /auth/register: "Membuat akun Supabase Auth; trigger
--     membuat baris profiles dengan role = user." Metadata diambil dari
--     raw_user_meta_data (full_name, phone, account_type, organization_name)
--     yang dikirim saat signUp. KHUSUS Supabase (membutuhkan skema auth).
-- ============================================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, email, phone, account_type, organization_name)
  VALUES (
    NEW.id,
    coalesce(NEW.raw_user_meta_data ->> 'full_name', split_part(NEW.email, '@', 1)),
    NEW.email,
    NEW.raw_user_meta_data ->> 'phone',
    coalesce(NEW.raw_user_meta_data ->> 'account_type', 'individu'),
    NEW.raw_user_meta_data ->> 'organization_name'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

COMMIT;
