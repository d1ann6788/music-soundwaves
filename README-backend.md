# SoundWave Backend — Dokumentasi Migrasi & Deployment

Dokumen ini menjelaskan backend baru yang menggantikan arsitektur BYOK
(Bring Your Own Key) sebelumnya, sesuai 7 prioritas yang diminta.

## Ringkasan Perubahan Arsitektur

```
SEBELUM:  Browser --langsung--> YouTube/Jamendo API (key milik user, di localStorage)

SEKARANG: Browser -> Netlify Function (/api/*) -> Cache (Redis/in-memory) -> Provider -> YouTube/Jamendo API
                                                                                (key di environment variable server)
```

## ⚠️ Trade-off yang Perlu Dipahami (bukan basa-basi, ini penting)

Migrasi ini **mengubah kuota YouTube dari per-user (BYOK) menjadi
bersama (1 key server)**. Ini keputusan yang diminta secara eksplisit,
tapi konsekuensinya nyata: 10.000 unit/hari (~100 pencarian unik/hari)
sekarang harus cukup untuk **SELURUH pengguna aplikasi**, bukan per
orang. Mitigasi yang sudah dibangun di backend ini:

- **Cache 6 jam** di Redis — pencarian yang sama (lintas SEMUA user)
  tidak memanggil YouTube API lagi selama masih dalam TTL.
- **Rate limit per-IP** (20 req/menit) — mencegah 1 user/bug menghabiskan
  kuota bersama sendirian.
- **Quota check sebelum call** — kalau kuota sudah habis, request baru
  ditolak dengan pesan jelas, bukan buang-buang 1 request lagi ke Google.
- **Peringatan bertingkat** (50/80/95%) — supaya Anda tahu lebih awal
  sebelum benar-benar habis.

**Kalau traffic bertumbuh besar**, opsi lanjutan (belum diimplementasikan,
perlu keputusan produk lebih lanjut): key rotation (beberapa
YOUTUBE_API_KEY, round-robin), atau evaluasi ulang apakah YouTube
tetap perlu jadi sumber utama vs. Jamendo yang kuotanya jauh lebih longgar.

## Menjalankan Secara Lokal — `npm run dev`

**Ini perintah yang sebelumnya HILANG dari migrasi** — sebelum ada backend,
Anda bisa buka `index.html` langsung atau pakai server statis apa saja.
Sejak ada `/api/*` yang di-redirect ke Netlify Functions (lihat `netlify.toml`),
server statis biasa TIDAK CUKUP lagi — bagian pencarian akan gagal total
karena `/api/search` dkk tidak ada yang menjawab.

```bash
npm install     # sekali saja, menginstal netlify-cli sebagai dev dependency
npm run dev     # menjalankan frontend statis + SEMUA Netlify Functions bersamaan
```

Setelah jalan, buka **http://localhost:8888** — bukan port lain. `netlify dev`
otomatis membaca `netlify.toml`, menjalankan static server DAN kelima function
(`search`, `browse`, `jamendo`, `health`, `quota-status`) di proses yang sama,
dan menerapkan redirect `/api/*` persis seperti di produksi Netlify. Isi
`.env` (dari `.env.example`) di root project dulu supaya function bisa baca
`YOUTUBE_API_KEY`/`JAMENDO_CLIENT_ID` — `netlify dev` otomatis memuat file
`.env` lokal (tidak perlu env var manual di terminal untuk development).

**Catatan verifikasi (jujur, bukan basa-basi)**: perintah ini SUDAH dicoba
dijalankan di lingkungan pengembangan sesi ini, dan hasilnya static server
menyala normal + **kelima function berhasil terdeteksi & dimuat** (`⬥ Loaded
function search`, dst — bukti `netlify.toml` dan struktur folder benar).
Satu langkah TERAKHIR dari startup `netlify dev` (bootstrap runtime Edge
Functions bawaan CLI-nya sendiri) gagal di sesi ini KARENA sandbox
pengembangan ini tidak punya akses jaringan ke CDN Netlify (cuma diizinkan ke
npm/GitHub) — proyek ini sendiri **tidak memakai Edge Functions sama sekali**,
jadi langkah itu di luar kendali kode proyek dan murni soal akses jaringan
lingkungan tempat perintah dijalankan. Di komputer Anda dengan akses internet
normal, ini akan lewat otomatis dalam beberapa detik pertama `npm run dev`
tanpa perlu tindakan tambahan apa pun.

## Setup Produksi (WAJIB sebelum deploy)

1. **Environment variables** — salin `.env.example` jadi isi env var di
   Netlify Dashboard > Site settings > Environment variables:
   - `YOUTUBE_API_KEY`, `JAMENDO_CLIENT_ID` — wajib untuk fitur pencarian jalan.
   - `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` — **wajib untuk produksi**.
     Tanpa ini, cache & rate limiter jatuh ke in-memory PER-INSTANCE function
     (Netlify bisa menjalankan banyak instance paralel & cold-start baru
     kapan saja — in-memory TIDAK dibagi antar-instance, jadi cache hit-rate
     & rate limit efektifnya jauh lebih rendah dari seharusnya di produksi).
     Daftar gratis di [upstash.com](https://upstash.com), buat database Redis,
     salin REST URL & token.
   - `ALLOWED_ORIGIN` — domain Netlify Anda (wajib, default cuma localhost).
2. **Deploy** — push ke git, Netlify otomatis build & deploy functions
   (sudah dikonfigurasi lewat `netlify.toml`).
3. **Verifikasi** — buka `https://domain-anda.netlify.app/api/health`,
   pastikan `"status": "healthy"`.

## Struktur Kode Backend

```
netlify/functions/
├── search.js          # Gateway utama — pencarian query teks (PRIORITAS 1 & 2)
├── browse.js           # Genre/trending (Jamendo)
├── jamendo.js           # Passthrough generik (halaman artis, radio mode, get-track)
├── health.js            # Monitoring (PRIORITAS 6)
├── quota-status.js      # Status kuota YouTube untuk ditampilkan ke user
└── lib/
    ├── cache.js               # Redis (Upstash) + fallback in-memory
    ├── rateLimiter.js         # Rate limit per-IP
    ├── quotaTracker.js        # Quota tracker YouTube SERVER-SIDE (dibagi bersama)
    ├── logger.js              # Logging terstruktur + hook error tracking (PRIORITAS 7)
    ├── cors.js                # CORS restriktif (PRIORITAS 4)
    └── providers/
        ├── MusicProvider.js      # Abstraction layer (PRIORITAS 3)
        ├── YouTubeProvider.js
        └── JamendoProvider.js
```

## Audit Checklist — Status per Item

### PRIORITAS 1 (KRITIS) — ✅ Selesai
- API key dihapus total dari frontend (`app-core.js`, `app-api.js`, `index.html`
  — termasuk onboarding overlay & input field yang dulu menampung key user).
- Seluruh `search()` (YouTube & Jamendo) sekarang di backend (`YouTubeProvider`/`JamendoProvider`).
- Gateway (`search.js`) menangani CORS → rate limit → quota check → cache → provider.

### PRIORITAS 2 (Penghematan Kuota) — ✅ Selesai
- Redis (Upstash) dengan fallback in-memory otomatis (`cache.js`).
- Cache metadata hasil pencarian, TTL 6 jam (search) / 1 jam (browse) / 30 menit (jamendo passthrough).
- Request tidak perlu berkurang lagi dari sisi jumlah PANGGILAN KE PROVIDER
  (sudah dioptimalkan di sesi sebelumnya: debounce, normalisasi query, dedupe
  in-flight, cache client-side persisten) — sekarang ditambah cache SERVER
  yang dibagi lintas semua user, lapisan kedua di atas cache client.

### PRIORITAS 3 (Arsitektur) — ✅ Selesai
- `MusicProvider` (base class) + `YouTubeProvider` + `JamendoProvider`,
  keduanya mengikuti kontrak balikan yang sama (`{results, nextPageToken, hasMore}`)
  supaya gateway tidak perlu tahu detail provider spesifik.

### PRIORITAS 4 (Keamanan) — ✅ Selesai
- API key dihapus dari localStorage sepenuhnya (dicek: `grep -rn "apiKey\|ytApiKey" app-*.js` sekarang nihil).
- Environment variables (`.env.example`, `.gitignore` mencegah commit `.env`).
- **Audit Supabase**: skema (`supabase-schema.sql`) sudah benar sejak awal —
  RLS aktif, 4 policy (select/insert/update/delete) semua di-scope `auth.uid() = user_id`,
  anon key memang didesain publik (aman lewat RLS, bukan lewat kerahasiaan key).
  Titik perhatian untuk skala BESAR (belum kritis di skala sekarang): `pushCloudData()`
  mengunggah `playlists`+`liked` sebagai 1 JSON blob tanpa batas ukuran — untuk power
  user dengan ribuan lagu di-like, ini bisa jadi besar. Mitigasi saat ini: sync
  bersifat MANUAL (tombol, bukan auto-trigger tiap perubahan), jadi tidak ada request
  storm. Kalau ke depannya perlu, solusinya adalah pecah jadi tabel relasional
  (1 baris per track per playlist) alih-alih 1 kolom JSONB besar.
- **Audit CORS**: `cors.js` — default RESTRIKTIF (`ALLOWED_ORIGIN` env var, bukan wildcard).
- **Audit autentikasi**: endpoint `/api/search`, `/api/browse`, `/api/jamendo` SENGAJA
  tidak butuh autentikasi (data yang dikembalikan bukan data pribadi, cuma hasil
  pencarian musik publik) — proteksinya lewat rate-limit + CORS, bukan auth. Endpoint
  yang MEMANG berurusan dengan data pribadi (playlist, liked, history) tetap lewat
  Supabase langsung dengan RLS (`app-auth.js`), tidak lewat backend baru ini sama sekali
  — desain ini SENGAJA dipertahankan karena RLS Supabase sudah teraudit benar & mengubahnya
  ke backend kustom cuma menambah permukaan serangan baru tanpa manfaat keamanan tambahan.

### PRIORITAS 5 (Performa) — ✅ Selesai
- **Audit event listener**: ditemukan & diperbaiki masalah nyata — `attachTrackHandlers()`
  dulu memasang listener BARU per-track di SETIAP render() (11 titik pemanggilan,
  hingga 6 listener/track). Diganti event delegation (1 listener di `#content`,
  dipasang sekali, `initTrackListDelegation()` di `app-ui.js`) — O(1) alih-alih O(n).
- **Audit rendering**: pola "innerHTML replace penuh per view" dipertahankan (bukan
  virtual DOM) — ini SENGAJA, karena kompleksitas migrasi ke framework reaktif tidak
  proporsional untuk ukuran app ini, dan innerHTML replace sudah cukup cepat untuk
  ukuran list yang realistis (puluhan-ratusan item, bukan puluhan ribu).
- **Audit memori**: tidak ditemukan memory leak sungguhan (listener lama ter-GC otomatis
  lewat innerHTML replace) — masalahnya murni soal REDUNDANSI KERJA per render, sudah
  diperbaiki lewat delegation di atas.
- **Audit request ganda**: sudah ditangani di sesi sebelumnya (in-flight dedupe, cache
  client-side, debounce filter+search) — sekarang ditambah cache SERVER sebagai lapisan kedua.

### PRIORITAS 6 (Skalabilitas) — ✅ Selesai
- **Load testing**: `scripts/load-test.js` (pakai `autocannon`, `npm run load-test`).
  **CATATAN JUJUR**: skrip ini TIDAK dijalankan terhadap server live dalam sesi ini —
  lingkungan development sandbox tidak punya akses jaringan ke Netlify/Upstash/YouTube.
  Anda perlu menjalankannya sendiri setelah deploy (`BASE_URL=https://situs-anda.netlify.app npm run load-test`).
- **Monitoring**: `/api/health` (status komponen: key configured, Redis configured,
  cache working) — hubungkan ke UptimeRobot/Better Uptime/Checkly (tier gratis cukup).
- **Queue**: untuk skala Netlify Functions (serverless, stateless, auto-scale), pola
  queue tradisional (BullMQ+Redis worker persisten) TIDAK cocok — Netlify Functions
  sendiri SUDAH auto-scale secara horizontal per-request, itulah "queue" implisitnya.
  Kalau nanti butuh job asinkron sungguhan (mis. pre-warming cache lagu trending
  terjadwal), itu use case BERBEDA yang lebih cocok pakai Netlify Scheduled Functions
  (cron bawaan Netlify), bukan BullMQ — tidak diimplementasikan di sesi ini karena
  belum ada kebutuhan konkret untuk itu.
- **CDN**: Netlify sudah otomatis menyajikan seluruh file statis (index.html, app-*.js,
  ikon) lewat CDN global mereka — tidak perlu setup tambahan, ini bawaan platform.

### PRIORITAS 7 (Produksi) — ✅ Selesai
- **Logging**: `logger.js` — JSON terstruktur, otomatis tertangkap Netlify Functions logs.
- **Error tracking**: hook `ERROR_TRACKING_WEBHOOK_URL` (opsional, kompatibel Sentry/Logtail/custom).
- **Backup**: `scripts/backup-supabase.mjs` — ekspor `user_data` ke JSON, dengan
  contoh GitHub Actions scheduled workflow di komentar filenya. Perlu `SUPABASE_SERVICE_ROLE_KEY`
  (dari dashboard Supabase, JANGAN pernah di frontend).
- **Recovery**: kombinasi Supabase Point-in-Time Recovery bawaan (tergantung tier —
  cek dashboard Anda) + backup logis manual di atas sebagai lapisan kedua.

## Testing

```bash
npm run dev           # jalankan frontend + backend bersamaan secara lokal (http://localhost:8888)
npm test              # frontend logic-tests.js + backend-tests.mjs
npm run test:backend  # cuma backend (28 test: gateway, cache, rate limit, quota, CORS)
npm run lint          # ESLint frontend + backend
npm run load-test     # load test (butuh server live, lihat catatan di atas)
```

Semua 28 test backend + 42 test frontend **lulus** terhadap kode di commit ini,
dijalankan dengan `YOUTUBE_API_KEY`/`JAMENDO_CLIENT_ID` palsu dan `fetch` di-mock
(tidak butuh key sungguhan atau Upstash Redis sungguhan untuk lulus test — cache
otomatis jatuh ke in-memory saat testing, sesuai desain fallback-nya).
