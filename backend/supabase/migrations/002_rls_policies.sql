-- ============================================================================
-- SisaHub — Row Level Security (RLS) untuk Supabase
-- Migrasi : 002_rls_policies.sql  (jalankan SETELAH 001_initial_schema.sql)
-- Sumber  : docs/openapi.yaml v1 + docs/api-rekonsilasi.md (repo SisaHub2)
-- ----------------------------------------------------------------------------
-- PERINGATAN — TINJAU SEBELUM PRODUKSI:
-- Policy di file ini adalah policy DASAR yang diturunkan dari deskripsi
-- endpoint di openapi.yaml (siapa boleh melihat/mengubah apa). File ini
-- BELUM diuji terhadap aplikasi nyata. Sebelum produksi, tim wajib:
--   1. Menguji setiap policy dengan peran anon, user biasa, pemilik,
--      pencari, dan admin (mis. lewat SQL Editor dengan impersonasi JWT).
--   2. Memastikan RPC (create_request, respond_request, cancel_request,
--      confirm_request) memakai SECURITY DEFINER secara sadar — RPC tersebut
--      melewati policy INSERT/UPDATE requests di bawah, memang sesuai kontrak
--      ("Insert langsung ke tabel requests ditutup oleh RLS; hanya lewat RPC").
--   3. Meninjau policy storage bucket `material-images` dan `avatars`
--      (policy storage.objects terpisah, tidak dibuat di file ini).
--   4. Memutuskan apakah view public_profiles memakai security_invoker
--      (PostgreSQL 15+ / Supabase) atau tetap berjalan sebagai pemilik view.
-- Role service_role Supabase selalu melewati RLS; kunci itu hanya untuk
-- backend tepercaya, jangan pernah dipakai di frontend.
-- ============================================================================

BEGIN;

-- ───────── Fungsi bantu ─────────
-- SECURITY DEFINER agar pemeriksaan admin tidak memicu RLS profiles
-- secara rekursif dari dalam policy tabel lain.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin' AND is_active
  );
$$;

-- Cegah eskalasi hak: pengguna biasa tidak boleh mengubah role, is_verified,
-- atau is_active miliknya sendiri (PATCH /me menolaknya dengan 422; trigger
-- ini adalah jaring pengaman di level database). Admin dan service_role
-- (auth.uid() NULL di konteks backend) dikecualikan.
CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND NOT public.is_admin()
     AND (NEW.role IS DISTINCT FROM OLD.role
          OR NEW.is_verified IS DISTINCT FROM OLD.is_verified
          OR NEW.is_active IS DISTINCT FROM OLD.is_active) THEN
    RAISE EXCEPTION 'Kolom role/is_verified/is_active tidak dapat diubah pengguna'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER profiles_prevent_privilege_escalation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_profile_privilege_escalation();

-- ───────── Aktifkan RLS di semua tabel ─────────
ALTER TABLE public.profiles              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_classifications    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.materials             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.material_images       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.favorites             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.requests              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.request_status_logs   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reuse_records         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.material_needs        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.impact_weight_factors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.impact_settings       ENABLE ROW LEVEL SECURITY;

-- ───────── Hak akses tabel (GRANT) untuk role Supabase ─────────
-- RLS tetap membatasi baris; GRANT hanya membuka akses level tabel.
GRANT SELECT ON public.categories, public.impact_weight_factors, public.impact_settings
  TO anon;
GRANT SELECT ON public.materials, public.material_images, public.material_needs,
                public.reviews, public.public_profiles
  TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.profiles, public.categories, public.ai_classifications, public.materials,
  public.material_images, public.favorites, public.requests, public.request_status_logs,
  public.reuse_records, public.reviews, public.reports, public.notifications,
  public.material_needs, public.impact_weight_factors, public.impact_settings
  TO authenticated;
GRANT SELECT ON public.public_profiles TO authenticated;

-- ============================================================================
-- profiles — baris lengkap hanya pemilik & admin. Profil publik dibaca lewat
-- view public_profiles (kolom aman saja, sesuai kontrak GET /profiles/{id}).
-- ============================================================================
CREATE POLICY profiles_select_own_or_admin ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_admin());

CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());
-- INSERT profiles hanya oleh trigger handle_new_user (SECURITY DEFINER) dan
-- service_role; tidak ada policy INSERT untuk pengguna.
-- DELETE akun ditangani Supabase Auth (FK ON DELETE CASCADE).

-- ============================================================================
-- categories — publik membaca kategori aktif; admin membaca semua dan
-- satu-satunya yang boleh menulis (POST/PATCH/DELETE /categories admin-only).
-- ============================================================================
CREATE POLICY categories_select_public ON public.categories
  FOR SELECT TO anon, authenticated
  USING (is_active OR public.is_admin());

CREATE POLICY categories_write_admin ON public.categories
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ============================================================================
-- materials — publik membaca listing selain inactive; pemilik & admin membaca
-- semuanya. Tulis: pemilik membuat/mengubah listingnya; admin boleh mengubah
-- (moderasi). DELETE sengaja TANPA policy: tidak ada hard delete material.
-- Catatan: penyembunyian koordinat presisi & listing milik pengguna
-- nonaktif (ditangguhkan) dilakukan lapisan API sesuai kontrak; RLS di sini
-- hanya mengatur kepemilikan/status dasar.
-- ============================================================================
CREATE POLICY materials_select_public ON public.materials
  FOR SELECT TO anon, authenticated
  USING (status <> 'inactive' OR owner_id = auth.uid() OR public.is_admin());

CREATE POLICY materials_insert_own ON public.materials
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid());

CREATE POLICY materials_update_own_or_admin ON public.materials
  FOR UPDATE TO authenticated
  USING (owner_id = auth.uid() OR public.is_admin())
  WITH CHECK (owner_id = auth.uid() OR public.is_admin());

-- ============================================================================
-- material_images — mengikuti visibilitas material induknya; tulis hanya
-- pemilik material atau admin.
-- ============================================================================
CREATE POLICY material_images_select_follow_material ON public.material_images
  FOR SELECT TO anon, authenticated
  USING (EXISTS (
    SELECT 1 FROM public.materials m
    WHERE m.id = material_images.material_id
      AND (m.status <> 'inactive' OR m.owner_id = auth.uid() OR public.is_admin())
  ));

CREATE POLICY material_images_write_owner_or_admin ON public.material_images
  FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.materials m
    WHERE m.id = material_images.material_id
      AND (m.owner_id = auth.uid() OR public.is_admin())
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.materials m
    WHERE m.id = material_images.material_id
      AND (m.owner_id = auth.uid() OR public.is_admin())
  ));

-- ============================================================================
-- favorites — murni milik sendiri.
-- ============================================================================
CREATE POLICY favorites_all_own ON public.favorites
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ============================================================================
-- requests — dibaca pencari, pemilik material, dan admin.
-- INSERT/UPDATE langsung SENGAJA tanpa policy (= ditolak RLS): semua
-- pembuatan dan perubahan status permintaan wajib lewat RPC SECURITY DEFINER
-- (create_request, respond_request, cancel_request, confirm_request) atau
-- service_role, persis seperti aturan di deskripsi POST /requests.
-- ============================================================================
CREATE POLICY requests_select_parties ON public.requests
  FOR SELECT TO authenticated
  USING (requester_id = auth.uid() OR owner_id = auth.uid() OR public.is_admin());

-- ============================================================================
-- request_status_logs — timeline dibaca pihak yang terkait dengan permintaan
-- induknya; penulisan hanya oleh RPC/service_role (tanpa policy tulis).
-- ============================================================================
CREATE POLICY request_status_logs_select_parties ON public.request_status_logs
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.requests r
    WHERE r.id = request_status_logs.request_id
      AND (r.requester_id = auth.uid() OR r.owner_id = auth.uid() OR public.is_admin())
  ));

-- ============================================================================
-- reuse_records — dibaca pemilik, pencari, admin; penulisan hanya oleh RPC
-- confirm_request / service_role (tanpa policy tulis).
-- ============================================================================
CREATE POLICY reuse_records_select_parties ON public.reuse_records
  FOR SELECT TO authenticated
  USING (requester_id = auth.uid() OR owner_id = auth.uid() OR public.is_admin());

-- ============================================================================
-- reviews — daftar ulasan bersifat publik (GET /profiles/{id}/reviews dan
-- /materials/{id}/reviews memakai security: []). Menulis: reviewer adalah
-- diri sendiri; syarat "permintaan completed & saya pihak terkait" ditegakkan
-- lapisan API/RPC (policy dasar ini tidak memeriksa status permintaan).
-- ============================================================================
CREATE POLICY reviews_select_public ON public.reviews
  FOR SELECT TO anon, authenticated
  USING (true);

CREATE POLICY reviews_insert_own ON public.reviews
  FOR INSERT TO authenticated
  WITH CHECK (reviewer_id = auth.uid());

-- ============================================================================
-- reports — pelapor melihat laporannya sendiri; admin melihat & mengubah
-- semua. Membuat laporan: reporter adalah diri sendiri.
-- ============================================================================
CREATE POLICY reports_select_own_or_admin ON public.reports
  FOR SELECT TO authenticated
  USING (reporter_id = auth.uid() OR public.is_admin());

CREATE POLICY reports_insert_own ON public.reports
  FOR INSERT TO authenticated
  WITH CHECK (reporter_id = auth.uid());

CREATE POLICY reports_update_admin ON public.reports
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ============================================================================
-- notifications — hanya pemiliknya. INSERT oleh sistem/RPC/service_role
-- (tanpa policy insert); UPDATE dibatasi menandai is_read milik sendiri.
-- ============================================================================
CREATE POLICY notifications_select_own ON public.notifications
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY notifications_update_own ON public.notifications
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY notifications_delete_own ON public.notifications
  FOR DELETE TO authenticated
  USING (user_id = auth.uid());

-- ============================================================================
-- material_needs — papan Dicari bersifat publik untuk dibaca; menulis dan
-- mengubah hanya pemilik kebutuhan.
-- ============================================================================
CREATE POLICY material_needs_select_public ON public.material_needs
  FOR SELECT TO anon, authenticated
  USING (true);

CREATE POLICY material_needs_insert_own ON public.material_needs
  FOR INSERT TO authenticated
  WITH CHECK (requester_id = auth.uid());

CREATE POLICY material_needs_update_own ON public.material_needs
  FOR UPDATE TO authenticated
  USING (requester_id = auth.uid())
  WITH CHECK (requester_id = auth.uid());

CREATE POLICY material_needs_delete_own ON public.material_needs
  FOR DELETE TO authenticated
  USING (requester_id = auth.uid());

-- ============================================================================
-- ai_classifications — log klasifikasi hanya dibaca pemilik log & admin.
-- INSERT untuk pengguna yang login (layanan AI dapat juga menulis lewat
-- service_role yang melewati RLS).
-- ============================================================================
CREATE POLICY ai_classifications_select_own_or_admin ON public.ai_classifications
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

CREATE POLICY ai_classifications_insert_own ON public.ai_classifications
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

CREATE POLICY ai_classifications_update_own_or_admin ON public.ai_classifications
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid() OR public.is_admin());

-- ============================================================================
-- Tabel asumsi dampak — publik membaca (GET /impact/assumptions bersifat
-- publik); hanya admin yang boleh mengubah faktor.
-- ============================================================================
CREATE POLICY impact_weight_factors_select_public ON public.impact_weight_factors
  FOR SELECT TO anon, authenticated
  USING (true);

CREATE POLICY impact_weight_factors_write_admin ON public.impact_weight_factors
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY impact_settings_select_public ON public.impact_settings
  FOR SELECT TO anon, authenticated
  USING (true);

CREATE POLICY impact_settings_write_admin ON public.impact_settings
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

COMMIT;
