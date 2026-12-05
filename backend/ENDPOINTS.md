# Pemetaan Endpoint Kontrak → Handler

Semua operasi dari `docs/openapi.yaml` v1 (59 operasi) di-mount di prefix
`/api/v1` (mengikuti `servers` pada kontrak). Tabel ini dihasilkan dari
openapi.yaml dan diverifikasi programatis terhadap route Express yang
terdaftar: **59/59 cocok, tidak ada yang hilang** (skrip verifikasi
menelusuri `app._router` dan membandingkan method + path ternormalisasi).

Satu route tambahan di luar kontrak: `GET /health` (health check server,
mengembalikan status proses + status koneksi database).

| # | Method | Path (kontrak) | operationId | File handler |
|---|--------|----------------|-------------|--------------|
| 1 | POST | `/auth/register` | register | `src/routes/auth.js` |
| 2 | POST | `/auth/login` | login | `src/routes/auth.js` |
| 3 | POST | `/auth/logout` | logout | `src/routes/auth.js` |
| 4 | POST | `/auth/forgot-password` | forgotPassword | `src/routes/auth.js` |
| 5 | POST | `/auth/reset-password` | resetPassword | `src/routes/auth.js` |
| 6 | POST | `/auth/change-password` | changePassword | `src/routes/auth.js` |
| 7 | GET | `/me` | getMe | `src/routes/me.js` |
| 8 | PATCH | `/me` | updateMe | `src/routes/me.js` |
| 9 | POST | `/me/avatar` | uploadAvatar | `src/routes/me.js` |
| 10 | GET | `/profiles/{id}` | getPublicProfile | `src/routes/profiles.js` |
| 11 | GET | `/categories` | listCategories | `src/routes/categories.js` |
| 12 | POST | `/categories` | createCategory | `src/routes/categories.js` |
| 13 | PATCH | `/categories/{id}` | updateCategory | `src/routes/categories.js` |
| 14 | DELETE | `/categories/{id}` | deleteCategory | `src/routes/categories.js` |
| 15 | GET | `/materials` | listMaterials | `src/routes/materials.js` |
| 16 | POST | `/materials` | createMaterial | `src/routes/materials.js` |
| 17 | GET | `/materials/{id}` | getMaterial | `src/routes/materials.js` |
| 18 | PATCH | `/materials/{id}` | updateMaterial | `src/routes/materials.js` |
| 19 | POST | `/materials/{id}/deactivate` | deactivateMaterial | `src/routes/materials.js` |
| 20 | POST | `/materials/{id}/reactivate` | reactivateMaterial | `src/routes/materials.js` |
| 21 | POST | `/materials/{id}/images` | uploadMaterialImage | `src/routes/materials.js` |
| 22 | DELETE | `/materials/{id}/images/{image_id}` | deleteMaterialImage | `src/routes/materials.js` |
| 23 | PUT | `/materials/{id}/favorite` | addFavorite | `src/routes/materials.js` |
| 24 | DELETE | `/materials/{id}/favorite` | removeFavorite | `src/routes/materials.js` |
| 25 | POST | `/materials/{id}/reports` | reportMaterial | `src/routes/materials.js` |
| 26 | GET | `/me/materials` | listMyMaterials | `src/routes/me.js` |
| 27 | GET | `/me/favorites` | listMyFavorites | `src/routes/me.js` |
| 28 | POST | `/requests` | createRequest | `src/routes/requests.js` |
| 29 | GET | `/requests` | listRequests | `src/routes/requests.js` |
| 30 | GET | `/requests/{id}` | getRequest | `src/routes/requests.js` |
| 31 | POST | `/requests/{id}/respond` | respondRequest | `src/routes/requests.js` |
| 32 | POST | `/requests/{id}/cancel` | cancelRequest | `src/routes/requests.js` |
| 33 | POST | `/requests/{id}/confirm` | confirmRequest | `src/routes/requests.js` |
| 34 | POST | `/requests/{id}/reviews` | createReview | `src/routes/requests.js` |
| 35 | GET | `/profiles/{id}/reviews` | listProfileReviews | `src/routes/reviews.js` |
| 36 | GET | `/materials/{id}/reviews` | listMaterialReviews | `src/routes/reviews.js` |
| 37 | GET | `/notifications` | listNotifications | `src/routes/notifications.js` |
| 38 | POST | `/notifications/{id}/read` | markNotificationRead | `src/routes/notifications.js` |
| 39 | POST | `/notifications/read-all` | markAllNotificationsRead | `src/routes/notifications.js` |
| 40 | GET | `/me/dashboard` | getMyDashboard | `src/routes/me.js` |
| 41 | GET | `/me/impact` | getMyImpact | `src/routes/me.js` |
| 42 | GET | `/recommendations` | getRecommendations | `src/routes/matching.js` |
| 43 | GET | `/materials/{id}/potential-seekers` | getPotentialSeekers | `src/routes/matching.js` |
| 44 | GET | `/impact/summary` | getImpactSummary | `src/routes/impact.js` |
| 45 | GET | `/impact/assumptions` | getImpactAssumptions | `src/routes/impact.js` |
| 46 | GET | `/needs` | listNeeds | `src/routes/needs.js` |
| 47 | POST | `/needs` | createNeed | `src/routes/needs.js` |
| 48 | GET | `/needs/{id}` | getNeed | `src/routes/needs.js` |
| 49 | PATCH | `/needs/{id}` | updateNeed | `src/routes/needs.js` |
| 50 | POST | `/needs/{id}/close` | closeNeed | `src/routes/needs.js` |
| 51 | GET | `/admin/stats` | adminStats | `src/routes/admin.js` |
| 52 | GET | `/admin/reports` | adminListReports | `src/routes/admin.js` |
| 53 | PATCH | `/admin/reports/{id}` | adminUpdateReport | `src/routes/admin.js` |
| 54 | GET | `/admin/materials` | adminListMaterials | `src/routes/admin.js` |
| 55 | PATCH | `/admin/materials/{id}/status` | adminSetMaterialStatus | `src/routes/admin.js` |
| 56 | GET | `/admin/users` | adminListUsers | `src/routes/admin.js` |
| 57 | PATCH | `/admin/users/{id}` | adminUpdateUser | `src/routes/admin.js` |
| 58 | POST | `/classify` | classifyImage | `src/routes/classify.js (+ src/classify-placeholder.js)` |
| 59 | GET | `/health` | aiHealth | `src/app.js (GET /api/v1/health)` |
