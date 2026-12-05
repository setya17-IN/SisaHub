# Backend SisaHub (Node.js + Express + PostgreSQL/Supabase)

Implementasi backend untuk website **SisaHub** (repo `mikuhime12/SisaHub2`)
mengikuti kontrak API v1 di `docs/openapi.yaml` (59 operasi) dan keputusan di
`docs/api-rekonsilasi.md`. Backend bekerja langsung di atas skema database
yang sudah dibuat sebelumnya (folder `supabase/` di repo: 15 tabel + view
`public_profiles`) — skema tidak diubah oleh backend ini.

## Cara menjalankan

Prasyarat: Node.js ≥ 18 dan database Supabase/PostgreSQL yang **sudah
dimigrasikan** (lihat bagian Migrasi di bawah).

```bash
cd backend
npm install
cp .env.example .env   # isi nilainya
npm run dev            # mode pengembangan (node --watch)
# atau
npm start              # mode biasa
```

Server bawaan berjalan di `http://localhost:4000`, API di prefix `/api/v1`
(mengikuti `servers` pada openapi.yaml), health check server di `GET /health`.

Uji cepat tanpa database:

```bash
npm test   # smoke test: /health 200, endpoint DB menjawab 503 rapi
```

## Variabel lingkungan

| Nama | Wajib | Keterangan |
|---|---|---|
| `PORT` | tidak (bawaan 4000) | Port HTTP. |
| `DATABASE_URL` | untuk endpoint DB | Connection string PostgreSQL Supabase (Session pooler). Kosong → server tetap hidup, endpoint DB menjawab 503. |
| `SUPABASE_URL` | untuk auth & storage | URL proyek Supabase; dipakai verifikasi JWT (JWKS), proxy Supabase Auth, dan Supabase Storage. |
| `SUPABASE_ANON_KEY` | untuk auth | Header `apikey` saat memanggil Supabase Auth. |
| `SUPABASE_SERVICE_ROLE_KEY` | untuk unggah file | **Rahasia penuh akses** — hanya di server; dipakai unggah foto/avatar ke Storage. |
| `SUPABASE_JWT_SECRET` | alternatif | Bila diisi, JWT diverifikasi lokal HS256 (legacy secret) tanpa JWKS. |
| `FRONTEND_ORIGIN` | tidak | Origin CORS (bawaan `http://localhost:3000`). |
| `AUTH_DEV_MODE` | jangan di production | `true` → token hanya di-*decode* tanpa verifikasi (khusus lokal tanpa proyek Supabase). |

## Struktur folder

```
backend/
├── package.json
├── .env.example
├── ENDPOINTS.md          # pemetaan 59 operasi kontrak → file handler
├── test/smoke.js         # smoke test tanpa database (npm test)
└── src/
    ├── server.js         # entrypoint: listen, graceful shutdown
    ├── app.js            # Express app: CORS, mount router /api/v1, 404 & error handler
    ├── config.js         # baca env
    ├── db.js             # pool pg, withTransaction, requireDb (503 rapi)
    ├── errors.js         # ApiError + kode error kontrak
    ├── http.js           # envelope sukses/paginasi kontrak
    ├── validate.js       # validasi body → 422 + details.fields
    ├── mappers.js        # baris DB → bentuk JSON kontrak
    ├── auth.js           # middleware requireAuth / optionalAuth / requireAdmin
    ├── supabase.js       # verifikasi JWT, proxy Supabase Auth, Storage
    ├── uploads.js        # multipart (multer) + cek magic bytes JPG/PNG/WebP
    ├── notifications.js  # helper tulis notifikasi
    ├── matching.js       # skor Smart Matching (40/25/20/10/5)
    ├── impact.js         # agregasi dampak dari reuse_records
    ├── classify-placeholder.js  # PENGGANTI AI sementara (lihat catatan)
    └── routes/
        ├── auth.js        # register/login/logout/forgot/reset/change-password
        ├── me.js          # /me, avatar, dashboard, impact, material & favorit saya
        ├── profiles.js    # profil publik
        ├── categories.js  # kategori (admin: CRUD)
        ├── materials.js   # material, foto, favorit, laporan
        ├── requests.js    # permintaan (transaksi stok) + ulasan atas permintaan
        ├── reviews.js     # daftar ulasan per profil/material
        ├── notifications.js
        ├── needs.js       # papan Dicari
        ├── matching.js    # /recommendations, potential-seekers
        ├── impact.js      # /impact/summary, /impact/assumptions
        ├── admin.js       # statistik, laporan, moderasi, pengguna
        └── classify.js    # POST /classify (AI Scanner)
```

## Migrasi database (lakukan dulu)

Backend ini tidak membuat tabel. Jalankan migrasi dari folder `supabase/` di
repo ini terlebih dahulu (berurutan `001_initial_schema.sql` →
`002_rls_policies.sql` → `seed.sql`) lewat SQL Editor Supabase, Supabase CLI,
atau `psql "$DATABASE_URL"`. Setelah itu buat dua bucket Storage:
`material-images` dan `avatars`. Panduan lengkap ada di `supabase/README.md`.

Catatan RLS: backend terhubung sebagai pemilik koneksi `DATABASE_URL`
(melewati RLS), jadi seluruh aturan kepemilikan ditegakkan di kode backend
(middleware auth + pemeriksaan pemilik/admin di setiap handler), selaras
dengan kontrak yang menempatkan aturan bisnis di lapisan API/RPC.

## Keputusan desain penting

- **Autentikasi = Supabase Auth.** Backend tidak menyimpan/memproses kata
  sandi sendiri: register/login/logout/pemulihan diteruskan ke Supabase Auth
  REST API, profil dibaca dari tabel `profiles`. Endpoint ber-`security`
  memverifikasi Bearer JWT lewat JWKS Supabase (`SUPABASE_URL`) atau HS256
  (`SUPABASE_JWT_SECRET`); role admin dibaca dari `profiles.role`.
- **Transaksi permintaan mengikuti kontrak persis**: stok **belum** berkurang
  saat `POST /requests` (hanya dicek → `STOCK_EXCEEDED` 409; pemilik sendiri →
  `SELF_REQUEST` 403; duplikat pending → `DUPLICATE_REQUEST` 409). Stok
  berkurang di `respond` (accept, baris material dikunci `FOR UPDATE`),
  dikembalikan di `cancel` dari `accepted`, dan di `confirm` selisih
  dikembalikan + dibuat `reuse_records`. Transisi lain → 409
  `INVALID_STATUS_TRANSITION`. Setiap perubahan menulis `request_status_logs`
  dan notifikasi.
- **Error selalu berbentuk envelope kontrak**
  `{ success: false, error: { code, message, details } }`; validasi memakai
  422 `VALIDATION_ERROR` dengan `details.fields` per field.
- **Koordinat publik dikaburkan** (~1 km, `is_approximate: true`); koordinat
  presisi hanya untuk pemilik, admin, dan pihak permintaan setelah `accepted`.

## Catatan jujur — placeholder & yang belum termasuk

1. **`POST /classify` BUKAN AI sungguhan.** `src/classify-placeholder.js`
   menebak kategori dari kata kunci pada *nama file* foto dan mengembalikan
   `model_version: 'placeholder-keyword-v0'`. Sesuai kontrak, hasil tetap
   dicatat ke `ai_classifications` dan `classification_id` dikembalikan.
   Model ML beneran (layanan FastAPI terpisah, tugas A2-24 s.d. A2-26) tinggal
   mengganti fungsi itu dengan kontrak respons yang sama.
2. **Unggah foto/avatar butuh Supabase Storage terkonfigurasi**
   (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`); tanpa itu endpoint unggah
   menjawab 503 dengan pesan jelas. File diverifikasi tipe & magic bytes
   (JPG/PNG/WebP, maks 5 MB → 413/415 sesuai kontrak).
3. **Rate limiting 429 belum diterapkan** (kontrak menyebutkannya untuk auth
   & classify) — tambahkan middleware rate limit sebelum production.
4. **Belum ada tes integrasi database** — validasi yang dilakukan: semua file
   lolos `node --check`, `npm install` bersih, dan smoke test tanpa database
   (`npm test`) lulus. Alur bisnis (stok, transisi, dampak) belum diuji
   terhadap database Supabase sungguhan; uji dulu di proyek staging.
5. Angka faktor berat/CO2e mengikuti tabel asumsi: selama
   `impact_weight_factors`/`impact_settings.co2e_kg_per_kg` belum diisi tim,
   `estimated_weight_kg` bisa 0 untuk satuan non-kg dan `estimated_co2e_kg`
   bernilai `null` — sesuai kontrak.
