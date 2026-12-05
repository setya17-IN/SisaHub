# Database SisaHub — PostgreSQL (Supabase)

Skema database untuk website **SisaHub** (repo `mikuhime12/SisaHub2`), disusun
mengikuti kontrak API v1 di `docs/openapi.yaml` (tugas A2-02) dan keputusan di
`docs/api-rekonsilasi.md`. Tidak ada tabel/kolom yang dikarang di luar kedua
dokumen itu; pengecualian kecil ditandai eksplisit di bagian
"Yang tidak ditemukan di kontrak".

## Isi folder

| File | Isi |
|---|---|
| `migrations/001_initial_schema.sql` | DDL lengkap: 15 tabel, 1 view, fungsi & trigger (updated_at, search_vector, batas 5 foto, registrasi Auth → profiles) |
| `migrations/002_rls_policies.sql` | Row Level Security Supabase: RLS aktif di semua tabel + policy dasar per peran |
| `seed.sql` | 6 kategori awal sesuai kontrak + baris pengaturan dampak (idempoten, aman diulang) |

## Daftar tabel & relasi

| Tabel | Isi | Relasi utama |
|---|---|---|
| `profiles` | Profil pengguna (skema `Profile`) | `id` → `auth.users` Supabase; dibuat trigger saat registrasi |
| `categories` | Kategori material, unik pada `name` dan `slug` | dirujuk `materials`, `material_needs`, `ai_classifications`, `impact_weight_factors` |
| `ai_classifications` | Log setiap pemanggilan AI Scanner (`POST /classify`) | `user_id` → profiles; `top_category_id` → categories; `material_id` → materials (diisi setelah listing dibuat) |
| `materials` | Listing material | `owner_id` → profiles; `category_id` → categories; `ai_classification_id` → ai_classifications |
| `material_images` | Foto listing (maks 5, ditegakkan trigger) | `material_id` → materials |
| `favorites` | Favorit pengguna (tanpa kolom catatan) | PK gabungan (`user_id`, `material_id`) |
| `requests` | Permintaan material | `material_id` → materials; `requester_id` & `owner_id` → profiles |
| `request_status_logs` | Timeline perubahan status permintaan | `request_id` → requests; `actor_id` → profiles |
| `reuse_records` | Catatan serah-terima terkonfirmasi (dasar perhitungan dampak) | `request_id` → requests (unik, 1 per permintaan) |
| `reviews` | Ulasan dua arah setelah transaksi selesai | `request_id` → requests; unik per (`request_id`, `reviewer_id`) |
| `reports` | Laporan atas listing | `material_id` → materials; `reporter_id` → profiles |
| `notifications` | Notifikasi pengguna (`request/review/match/system`) | `user_id` → profiles |
| `material_needs` | Papan "Dicari" | `requester_id` → profiles; `category_id` → categories |
| `impact_weight_factors` | Faktor berat kg per satuan, per kategori | unik per (`category_id`, `unit`) |
| `impact_settings` | Satu baris: faktor emisi `co2e_kg_per_kg` + catatan metodologi | — |

View `public_profiles` menyediakan kolom aman untuk profil publik
(tanpa email, telepon, dan koordinat), sesuai kontrak `GET /profiles/{id}`.

## Keputusan desain (mengikuti dokumen rekonsiliasi)

- **Enum = CHECK constraint**, bukan tipe `ENUM` PostgreSQL, supaya nilai mudah
  diubah. Nilainya persis kontrak: kondisi `baru/baik/cukup`, harga
  `gratis/berbayar`, jenis akun `individu/umkm/komunitas/institusi`, peran
  hanya `user/admin`, status material `available/reserved/completed/inactive`,
  status permintaan `pending/accepted/rejected/cancelled/completed`, dsb.
- **Slug kategori** berstrip dengan pola `^[a-z0-9]+(-[a-z0-9]+)*$`.
- **Tidak ada hard delete material** — nonaktifkan (`inactive`). Kolom
  `materials.moderated_by_admin` membedakan nonaktif oleh admin (pemilik tidak
  boleh mengaktifkan sendiri, `MODERATED_BY_ADMIN`).
- **Stok**: `quantity_available` + `quantity_total` dengan CHECK
  `0 <= available <= total`; `price` wajib terisi bila `berbayar` dan wajib
  kosong bila `gratis` (CHECK gabungan).
- **Pesan permintaan satu kolom** `requests.message`; timeline adalah baris
  `request_status_logs`, bukan JSON di tabel requests.
- **Aturan transisi & stok** (`SELF_REQUEST` 403, `STOCK_EXCEEDED` 409, jumlah
  ≤ 0 → 422, transisi tidak sah → 409 `INVALID_STATUS_TRANSITION`) ditegakkan
  **RPC** sesuai kolom `x-rpc` di openapi.yaml (`create_request`,
  `respond_request`, `cancel_request`, `confirm_request`) — RPC tersebut
  **belum** termasuk paket ini. Sebagai jaring pengaman, database sudah punya:
  CHECK `requested_quantity > 0`, CHECK `requester_id <> owner_id`, dan indeks
  unik parsial satu permintaan `pending` per (material, pencari) untuk
  `DUPLICATE_REQUEST`, serta satu laporan `open` per (listing, pelapor) untuk
  `ALREADY_REPORTED`.
- **Pencarian**: `search_vector` (tsvector, konfigurasi `indonesian`) pada
  `materials` (judul A, tag B, deskripsi C, kota D) dan `material_needs`,
  diisi trigger; `materials.tags` dibatasi maks 5 oleh CHECK.
- **Dampak**: angka dampak hanya berasal dari `reuse_records`;
  `estimated_co2e_kg = estimated_weight_kg × co2e_kg_per_kg`. Nilai faktor
  **tidak** diisi seed karena kontrak tidak menyebut angka apa pun — selama
  kosong, `estimated_co2e_kg` bernilai `null` sesuai kontrak.
- **RLS (file 002)**: profil hanya dibaca pemilik/admin (publik lewat view),
  material non-`inactive` dibaca publik, favorit & notifikasi murni milik
  sendiri, permintaan hanya terlihat pencari/pemilik/admin, dan
  **INSERT/UPDATE langsung ke `requests`, `request_status_logs`,
  `reuse_records` ditutup** (tanpa policy) karena kontrak mewajibkan jalur RPC.
  Header file 002 memuat daftar hal yang wajib ditinjau sebelum produksi.

## Cara menjalankan migrasi di Supabase

Jalankan berurutan: `001` → `002` → `seed.sql`. Tiga pilihan cara:

**A. SQL Editor (paling sederhana)**
1. Buka proyek Supabase → **SQL Editor** → *New query*.
2. Tempel isi `migrations/001_initial_schema.sql`, klik **Run**. Ulangi untuk
   `002_rls_policies.sql`, lalu `seed.sql`.

**B. Supabase CLI**
```bash
supabase link --project-ref <ref-proyek>
# salin file ke folder migrasi proyek dengan penomoran CLI, mis.:
#   supabase/migrations/20261205000001_initial_schema.sql  (isi 001)
#   supabase/migrations/20261205000002_rls_policies.sql    (isi 002)
supabase db push
# seed: tempel seed.sql ke supabase/seed.sql agar ikut `supabase db reset`,
# atau jalankan manual lewat SQL Editor.
```

**C. psql dengan DATABASE_URL**
```bash
psql "$DATABASE_URL" -f migrations/001_initial_schema.sql
psql "$DATABASE_URL" -f migrations/002_rls_policies.sql
psql "$DATABASE_URL" -f seed.sql
```
Gunakan connection string dari **Project Settings → Database** (Session
pooler). File 001 membuat trigger pada `auth.users`, jadi hanya bisa jalan di
database Supabase (atau Postgres yang memiliki skema `auth` ala Supabase).

Setelah migrasi, buat dua bucket Supabase Storage (belum dibuat oleh skrip
ini): **`material-images`** (foto listing) dan **`avatars`** (foto profil),
lalu atur policy `storage.objects`-nya.

## Pemetaan endpoint kontrak → tabel

| Endpoint (kelompok) | Tabel |
|---|---|
| `POST /auth/register`, `/auth/*` | `auth.users` (Supabase) + `profiles` (trigger) |
| `GET/PATCH /me`, `POST /me/avatar`, `GET /profiles/{id}` | `profiles`, view `public_profiles` |
| `GET/POST/PATCH/DELETE /categories…` | `categories` |
| `GET/POST/PATCH /materials…`, `/me/materials` | `materials` (+ `categories`, `profiles`) |
| `POST/DELETE /materials/{id}/images…` | `material_images` (+ bucket `material-images`) |
| `PUT/DELETE /materials/{id}/favorite`, `GET /me/favorites` | `favorites` |
| `POST /materials/{id}/reports`, `/admin/reports…` | `reports` |
| `POST /requests`, `…/respond`, `…/cancel`, `…/confirm` (RPC) | `requests`, `request_status_logs`, `materials` (stok), `reuse_records` (saat confirm) |
| `POST /requests/{id}/reviews`, `GET …/reviews` | `reviews` |
| `GET /notifications…` | `notifications` |
| `GET /me/dashboard`, `/me/impact`, `/impact/summary` | agregat `materials`, `requests`, `favorites`, `notifications`, `reuse_records` |
| `GET /impact/assumptions` | `impact_weight_factors`, `impact_settings` |
| `GET/POST/PATCH /needs…`, `…/close` | `material_needs` |
| `GET /recommendations`, `/materials/{id}/potential-seekers` | hitungan Smart Matching dari `materials`, `material_needs`, `profiles` (koordinat) |
| `/admin/stats`, `/admin/materials…`, `/admin/users…` | agregat & update `materials`, `reports`, `profiles` |
| `POST /classify` (layanan AI terpisah) | `ai_classifications` |

## Validasi yang sudah dilakukan

Ketiga file SQL diperiksa secara **statis** dengan parser grammar PostgreSQL
asli (`pglast`): 001 = 74 pernyataan valid, 002 = 56 valid, seed = 4 valid.
Urutan pembuatan tabel diperiksa menghormati seluruh foreign key, dan semua
tabel dipastikan mendapat RLS di file 002. Migrasi **belum dijalankan** ke
database mana pun — jalankan dulu di proyek Supabase percobaan/staging.

## Yang tidak ditemukan di kontrak (tidak ditutupi)

1. **Angka faktor berat & emisi** — `ImpactAssumptions` hanya menetapkan
   bentuknya; tidak ada satu pun nilai `kg_per_unit` / `co2e_kg_per_kg` di
   openapi.yaml, jadi seed tidak mengisi angka.
2. **Nama tampilan kategori** selain "Kertas & kardus" (satu-satunya contoh
   nama di skema `Category`) — nama lain di seed adalah bentuk tampilan wajar
   dari slug-nya (`Kain`, `Kayu`, `Plastik`, `Logam`, `Bahan kerajinan`).
3. **Kolom penyimpanan foto klasifikasi AI** — kontrak tidak menetapkan apakah
   foto `POST /classify` disimpan; `ai_classifications.image_url` dibuat
   nullable untuk berjaga-jaga.
4. **`material_images.storage_path`** — kontrak hanya menyebut bucket
   `material-images` dan bahwa foto dihapus "juga dari storage"; nama kolom
   path adalah tambahan teknis kecil agar penghapusan storage bisa dilakukan.
5. **Isi RPC** (`create_request`, `respond_request`, `cancel_request`,
   `confirm_request`, `get_recommendations`, `impact_summary`) — kontrak
   menamai RPC dan aturannya, tetapi tidak memberi badan SQL-nya; itu pekerjaan
   migrasi berikutnya.
6. **Policy Supabase Storage** untuk bucket `material-images` dan `avatars`
   belum termasuk paket ini.
7. **Default `account_type='individu'` dan `show_contact_after_accept=true`**
   — kontrak mewajibkan kedua kolom ada tetapi tidak menetapkan nilai bawaan;
   bawaan ini dipilih di migrasi dan mudah diubah.
