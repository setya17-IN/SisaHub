# SisaHub
Platform penghubung material sisa layak pakai (waste to worth) dengan Smart Matching dan AI Material Scanner.

# SisaHub: Rekonsiliasi Kontrak API (A2-02)

Pendamping `openapi.yaml` v1. Isinya: keputusan yang perlu disetujui Anggota 1, perbedaan antara frontend (`SisaHub2/frontend`) dan PDF, serta hal yang di luar PDF.
Aturan yang dipakai: **PDF menang untuk database dan aturan bisnis**; frontend menyesuaikan, kecuali ada kebutuhan UI yang jelas.

## 1. Keputusan yang perlu disepakati (review Anggota 1)

| # | Keputusan | Alasan |
|---|---|---|
| 1 | Nilai enum API memakai nilai PDF (`baru/baik/cukup`, `gratis/berbayar`, `individu/umkm/komunitas/institusi`) | Enum database sudah ditetapkan di PDF 3.2; frontend saat ini memakai `new/good/fair`, `free/paid`, `individual/business/community` |
| 2 | Kategori memakai **slug** berstrip (`kertas-kardus`), juga di response AI | PDF menulis `kertas_kardus` di contoh AI, tetapi frontend dan URL memakai `kertas-kardus`; satu format lebih aman. Model AI cukup memetakan label kelasnya ke slug |
| 3 | `STOCK_EXCEEDED` selalu **409**, `SELF_REQUEST` **403**, jumlah ≤ 0 → **422** | PDF hanya menetapkan 409 untuk `INVALID_STATUS_TRANSITION`; sisanya konsisten dengan arti HTTP |
| 4 | Satu aksi satu endpoint untuk permintaan: `respond` (accept/reject), `cancel`, `confirm` | Memetakan 1:1 ke RPC PDF 3.4 |
| 5 | Detail permintaan memuat `allowed_actions` | Frontend tidak perlu menduplikasi aturan status untuk menampilkan tombol |
| 6 | Pesan permintaan hanya satu kolom `message` | Tabel `requests` di PDF hanya punya `message`; form frontend punya "Rencana penggunaan" + "Pesan", digabung di UI |
| 7 | `POST /classify` mengembalikan `classification_id`; `POST /materials` menerima `ai_classification_id` | Supaya `ai_suggested_category_id`, `ai_confidence`, dan `is_corrected` terisi (bahan evaluasi akurasi nyata, A2-24 sampai A2-26) |

## 2. Perbedaan frontend ↔ kontrak (frontend perlu disesuaikan)

| Area | Di frontend sekarang | Di kontrak | Tindakan frontend |
|---|---|---|---|
| Kondisi | `new / good / fair` | `baru / baik / cukup` | Ganti tipe dan label |
| Harga | `free / paid`, `priceAmount` | `gratis / berbayar`, `price` | Ganti nama field |
| Jumlah | `quantity` | `quantity_available` dan `quantity_total` | Tampilkan tersedia; form pakai `quantity_total` |
| Jenis akun | `individual / business / community` | `individu / umkm / komunitas / institusi` | Ganti opsi; tambah "institusi" |
| Peran | `owner / seeker / admin` | `user / admin` | Satu akun bisa membagikan dan mencari; radio "Saya ingin..." saat daftar hanya UI, tidak dikirim. Opsi "Jenis akun: pemilik/pencari/keduanya" di Pengaturan dihapus |
| Status material | ada `removed` | hanya `available, reserved, completed, inactive` | Aksi admin "Hapus" menjadi "Nonaktifkan" (tidak ada hard delete, PDF 3.3) |
| Status laporan | `open / resolved / dismissed` | `open / reviewed / dismissed / actioned` | `resolved` → `actioned` |
| Laporan | target `listing/user/review`, ada `severity` | hanya laporan **listing**; `severity` dihapus | Sembunyikan jenis target lain dan kolom tingkat keparahan |
| Moderasi admin | `pendingListings`, tombol "Setujui" | tidak ada status pending; ada `listings_with_open_reports` | Ganti kartu; "Setujui" jadi "Aktifkan" |
| Status pengguna admin | `active / suspended / pending` | `is_active` + `is_verified` | `pending` = belum terverifikasi |
| Permintaan | `quantity`, `note`, `unread`, `timeline[{done}]` | `requested_quantity`, `message`, `timeline` (log status), `allowed_actions` | Susun tampilan timeline dari log |
| Notifikasi | `description`, `read`, `href`, tipe `message` | `body`, `is_read`, `link`; tipe `request/review/match/system` | Ganti nama; hapus tipe `message` |
| Favorit | field `note` | tidak ada | Hapus catatan |
| Ulasan | `helpful`, `authorRole` | tidak ada `helpful`; `reviewer.account_type` | Hapus tombol "membantu" |
| Profil publik | `followers`, `responseTime`, `badges` | tidak ada | Hapus, atau tandai "segera" |
| Material | `views`, "dapat dinegosiasikan", "Simpan draf" | tidak ada | Hapus; `popular` = jumlah favorit |
| Scanner AI | menampilkan kondisi, judul saran, tag saran, catatan | hanya top-3 kategori + `uncertain` | Model hanya 6 kelas (PDF 3.5). Hapus tampilan kondisi dan judul saran, atau minta fitur itu jadi tugas baru |
| Impact | `co2AvoidedKg`, `communityMembers`, `activeCities` | `estimated_co2e_kg` (boleh `null`), `active_users`, `active_cities` | Nama berubah; CO2 butuh faktor emisi di tabel asumsi |
| Penanganan pesan/chat | tombol "Kirim pesan" | tidak ada | Gunakan kontak setelah `accepted` (WhatsApp dari `contact.whatsapp_url`) |

## 3. Tambahan di luar PDF (perlu kolom/tabel baru, putuskan sebelum migrasi A2-05)

| Tambahan | Alasan |
|---|---|
| `categories.slug` | Frontend dan filter memakai slug |
| `profiles.bio`, `profiles.latitude/longitude` | Bio ada di Pengaturan; koordinat profil dibutuhkan skor jarak Smart Matching (PDF tidak menyebut sumber koordinat pencari) |
| `materials.tags` (maks 5) | Ada di form dan kartu; ikut `search_vector` |
| `reports.detail` | Form laporan punya keterangan; PDF hanya `reason` |
| `material_needs.deadline`, `urgency` | Dipakai halaman Dicari; `matches_count` dihitung |
| Faktor emisi CO2e di tabel asumsi dampak | Kartu dampak menampilkan CO2; bila tidak mau, hapus `estimated_co2e_kg` |
| Endpoint `/auth/change-password`, `/me/avatar`, `/me/materials` | Dipakai halaman Pengaturan dan Dashboard |

## 4. Hal di frontend yang sengaja tidak dimasukkan

- Preferensi notifikasi (email, Smart Match, promosi) dan toggle "Profil publik/Tampilkan kota": tidak ada di PDF.
- "Sesi aktif / akhiri sesi lain": ditangani Supabase Auth, bukan kontrak API.
- Halaman statis (Panduan, Privasi, Syarat, Material Terlarang, Tentang): berisi naskah A2-41, tanpa API.
- Fitur pengikut (followers) dan pesan antarpengguna.

## 5. Prioritas endpoint

Dari 59 operasi: **40 Must**, **11 Should** (notifikasi, ganti kata sandi, AI, Smart Matching, dampak), **8 Could** (ulasan, papan Dicari). Bila waktu menipis, potong sesuai bagian 6 di PDF; kolom `x-priority` memudahkan pemfilteran.

## 6. Langkah berikutnya

1. Anggota 1 meninjau bagian 1 dan 2 lewat PR; perubahan nama field dicatat di `openapi.yaml`.
2. Taruh `openapi.yaml` di `docs/`, lalu jalankan `npx openapi-typescript docs/openapi.yaml -o frontend/lib/api/schema.d.ts` (file itu sekarang masih kosong).
3. Anggota 1 membuat handler MSW di `frontend/mocks/handlers` dari contoh di spec.
4. Migrasi (A2-05) menyesuaikan bagian 3 setelah disetujui.