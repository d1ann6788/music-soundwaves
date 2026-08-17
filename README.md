# SoundWave — Dokumentasi Developer

Aplikasi streaming musik gratis berbasis web (PWA). Dipecah jadi beberapa
file modular (bukan lagi 1 file raksasa) supaya lebih mudah dirawat, tetap
**tanpa proses build** (semua file dimuat langsung sebagai script/stylesheet
biasa) — cukup hosting statis (Netlify, GitHub Pages, atau server lokal biasa).

## Struktur File

```
index.html         — markup HTML saja (~260 baris), memuat file-file di bawah
style.css           — seluruh styling (dulunya inline di <style>)
app-core.js         — MODUL DASAR tanpa dependensi ke file app-* lain mana pun.
                      Berisi `state` global, util murni (escapeHtml, fmtTime,
                      persist), sistem `uiHooks` (lihat bagian Modularisasi di
                      bawah), dan diagnostik/error log ringan.
supabase-config.js  — SATU-SATUNYA file yang perlu diedit untuk aktifkan akun
                      cloud (isi Project URL + anon key dari dashboard Supabase)
supabase-schema.sql — skema tabel + Row Level Security, dijalankan sekali di
                      SQL Editor Supabase
app-auth.js         — autentikasi (daftar/masuk/keluar) & sinkronisasi cloud
                      via Supabase; nonaktif otomatis & aman kalau
                      supabase-config.js belum diisi
app-player.js       — audio engine (crossfade, EQ, visualizer, kontrol
                      play/pause/seek/volume), lirik sinkron
app-api.js          — pemanggilan API eksternal (Jamendo, YouTube), search,
                      penyimpanan API key, onboarding
app-ui.js           — semua fungsi render*(), halaman Pengaturan, mode Radio/
                      rekomendasi, UI form akun, panel diagnostik
sw.js               — service worker (caching offline bertingkat)
manifest.json       — manifest PWA
tests/verify-module-graph.mjs — verifikasi otomatis bahwa seluruh import/export
                      antar modul ES benar-benar nyambung (lihat bagian
                      Modularisasi)
logic-tests.js      — tes unit fungsi murni (parsing LRC, mapping data, dst)
.github/workflows/tests.yml — CI otomatis (GitHub Actions), menjalankan KEDUA
                      test suite di atas + validasi sintaks di setiap push/PR
```

## Modularisasi: ES Module Sungguhan (bukan lagi script global)

Sejak revisi ini, keenam file JS (`app-core.js`, `supabase-config.js`,
`app-player.js`, `app-api.js`, `app-auth.js`, `app-ui.js`) dimuat sebagai
**ES module asli** (`<script type="module" src="...">`), bukan lagi script
global biasa. Konsekuensinya:

- Setiap file punya scope sendiri-sendiri — tidak ada lagi polusi variabel
  global. Ketergantungan antar file eksplisit lewat `import`/`export` di
  bagian atas tiap file, gampang dilacak.
- **Urutan `<script>` di `index.html` tidak lagi krusial** seperti dulu —
  browser otomatis me-resolve seluruh graph dependensi dari pernyataan
  `import` masing-masing modul, terlepas dari urutan tag di HTML.

**Circular dependency**: `app-player`, `app-api`, dan `app-auth` semuanya
perlu "memicu" render ulang UI (mis. setelah lagu berganti, setelah search
selesai, setelah login), sementara `app-ui` juga perlu memanggil fungsi dari
ketiganya. Ini circular dependency asli. Solusinya bukan import melingkar
(rapuh, rawan *temporal dead zone*), tapi pola **hook registry** di
`app-core.js`:

```js
// app-core.js
export const uiHooks = { render: null, showToast: null, /* ... */ };
export function registerUIHooks(hooks){ Object.assign(uiHooks, hooks); }
```

`app-ui.js` mendaftarkan semua fungsi render-nya sekali lewat
`registerUIHooks({...})` di dekat akhir file. File lain (`app-player`,
`app-api`, `app-auth`) tidak pernah `import` apa pun dari `app-ui.js` — kalau
perlu memicu render, mereka panggil `uiHooks.render()` dst. Arah import jadi
**satu arah** (`app-ui` → `app-player`/`app-api`/`app-auth`), tidak ada lagi
siklus.

**Kenapa ini aman** (bukan sekadar diklaim): semua pemanggilan `uiHooks.xxx()`
sudah diverifikasi manual berada **di dalam fungsi/event handler**, bukan di
level atas modul — jadi tidak masalah kalau saat modul itu pertama kali
dievaluasi, `app-ui.js` belum sempat memanggil `registerUIHooks()`; yang
penting itu sudah terjadi sebelum pengguna benar-benar berinteraksi.

**Verifikasi otomatis**: karena saya (Claude) tidak punya browser sungguhan
untuk menguji ini, saya pakai fakta bahwa **Node.js sendiri memvalidasi
resolusi `import`/`export`** di tahap *linking*, sebelum kode top-level
modul dieksekusi — persis mekanisme yang sama dipakai browser. Jalankan:

```bash
node tests/verify-module-graph.mjs
```

Script ini men-stub minimal API browser (`document`, `localStorage`, dst)
lalu meng-import tiap file satu-satu. Kalau ada `import` yang namanya tidak
cocok dengan `export` di file sumbernya, Node akan melempar
`SyntaxError: The requested module '...' does not provide an export named '...'`
—persis di titik itulah bug akan ketahuan, sebelum sempat di-deploy.

- **Tidak ada framework** (murni vanilla JS). Semua state ada di objek global
  `state = {...}` di bagian atas `app-player.js`.
- **Render pattern**: setiap perubahan state diikuti pemanggilan `render()`,
  yang mendelegasikan ke `renderHome()`, `renderSearch()`, `renderQueue()`, dst
  sesuai `state.view`. Ini bukan virtual-DOM — tiap render menimpa `innerHTML`
  penuh dari elemen `#content`. Sengaja disederhanakan demi kesederhanaan;
  kalau proyek berkembang, pertimbangkan pindah ke framework reaktif (React/Vue).

## Dua Sumber Musik

| Sumber | Field `source` | Mekanisme Putar | Catatan |
|---|---|---|---|
| Jamendo | `'jamendo'` | elemen `<audio>` native | Legal, bebas iklan, unduhan resmi jika `audiodownload_allowed` |
| YouTube | `'youtube'` | YouTube IFrame Player API (`ytPlayer`) | Legal via embed resmi, tapi ada iklan & kuota API lebih ketat |

Fungsi `currentSource()` menentukan mesin mana yang aktif berdasarkan track
yang sedang di `state.queue[state.queueIndex]`. Semua kontrol pemutaran
(`playerPlay`, `playerPause`, `playerSeek`, `playerSetVolume`) adalah
abstraksi yang otomatis memilih mesin yang tepat — **selalu panggil fungsi
ini, jangan panggil `audioElA`/`ytPlayer` langsung dari luar**, supaya logic
tetap konsisten.

## Crossfade (Dual-Audio-Element)

Durasi crossfade sekarang bisa diatur user di Pengaturan → "Transisi Antar
Lagu" (0-12 detik, 0 = mati total). Nilainya disimpan di `state.crossfadeSec`
(bukan lagi konstanta tetap), dibaca lewat `getCrossfadeSec()` di
`app-player.js`.

Ada 2 elemen `<audio>` di HTML: `#audioElA` dan `#audioElB`. Variabel JS
`activeAudio` / `idleAudio` (bukan `const`, sengaja `let`) menunjuk salah satu
dari keduanya secara bergantian.

Kenapa 2 elemen, bukan 1? Karena `AudioContext.createMediaElementSource()`
hanya boleh dipanggil **sekali seumur hidup** per elemen `<audio>` — jadi kita
tidak bisa membuat elemen `<audio>` baru tiap crossfade. Sebagai gantinya,
kedua elemen dipasangi `MediaElementSource` + `GainNode` permanen sejak awal
(lihat `ensureAudioGraph()`), lalu crossfade tinggal menaik-turunkan nilai
`gain.value` dua node itu secara paralel (lihat `performCrossfade()`).

Urutan node audio lengkap:
```
audioElA ─┐
          ├─> gainA ─┐
audioElB ─┘          ├─> analyser ─> bassFilter ─> trebleFilter ─> limiterNode ─> destination
          gainB ─────┘
```

**PERHATIAN**: `ensureEqNodes()` dan `ensureLimiter()` sama-sama melakukan
`disconnect()` lalu `connect()` ulang pada node yang sama. Kalau menambah
node baru ke chain ini di masa depan, pastikan urutan pemanggilan tetap benar
(EQ dibangun dulu, baru limiter disambung setelah treble — lihat komentar di
`ensureEqNodes()`).

## Data & Penyimpanan

Semua data pengguna (playlist, favorit, riwayat, pengaturan) disimpan di
**localStorage** milik browser, per-perangkat. Tidak ada backend/database
sungguhan. Lihat bagian "Backup & Sinkronisasi" di bawah untuk cara memindah
data antar perangkat.

Kunci localStorage yang dipakai:
- `soundwave_jamendo_key`, `soundwave_youtube_key` — API key
- `soundwave_liked`, `soundwave_playlists`, `soundwave_history` — data musik
- `soundwave_theme`, `soundwave_eq` — preferensi tampilan
- `soundwave_resume` — posisi lagu terakhir untuk fitur lanjutkan
- `soundwave_jsonbin_key` — Master Key untuk cloud sync (lihat di bawah)
- `soundwave_downloaded_meta` — daftar metadata lagu offline (blob asli ada
  di Cache API, bukan localStorage, karena localStorage tidak cocok untuk
  file besar)

## Akun, Backup & Sinkronisasi

Sekarang ada **3 lapis** cara data disimpan/dipindah antar perangkat, dari yang
paling sederhana sampai paling lengkap:

1. **Export/Import manual** (`exportBackup()` / `handleImportFile()`) — selalu
   tersedia, tanpa syarat apa pun. Unduh file `.json`, upload lagi di perangkat
   lain. Cara paling andal untuk backup sesekali.
2. **Akun & sinkronisasi cloud sungguhan** (Supabase Auth + Postgres) — lihat
   `app-auth.js`. Data (`playlists`, `liked`, `history`) tersimpan di tabel
   `public.user_data`, dilindungi Row Level Security supaya setiap user cuma
   bisa akses barisnya sendiri (lihat `supabase-schema.sql`). Ini pengganti
   permanen dari eksperimen sebelumnya yang memakai jsonbin.io (pihak ketiga
   tanpa akun) — sekarang benar-benar berbasis akun (email + password).

   **Cara mengaktifkan** (developer, sekali saja):
   1. Buat project gratis di [supabase.com](https://supabase.com)
   2. Buka SQL Editor, jalankan seluruh isi `supabase-schema.sql`
   3. Buka Project Settings → API, salin **Project URL** dan **anon public
      key** (bukan `service_role`!)
   4. Tempel keduanya di `supabase-config.js`

   Kalau `supabase-config.js` belum diisi, seluruh fitur akun otomatis
   nonaktif dengan aman (`isSupabaseConfigured()` return `false`) — aplikasi
   tetap berjalan normal, cuma section "Akun & Sinkronisasi Cloud" di
   Pengaturan menampilkan pesan bahwa fitur belum dikonfigurasi, bukan error.
3. **`supabase-js` dimuat lewat CDN** (`https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2`)
   tanpa build step, tetap konsisten dengan arsitektur file statis proyek ini.

**Keamanan anon key**: anon key di `supabase-config.js` AMAN untuk publik/
client-side — memang didesain begitu oleh Supabase. Yang menjaga keamanan
data bukan kerahasiaan key ini, tapi Row Level Security di database (lihat
`supabase-schema.sql`). Jangan pernah taruh `service_role` key di kode
client manapun — itu baru benar-benar rahasia.

## Lirik Sinkron

Memakai [LRCLIB](https://lrclib.net) — API publik gratis tanpa API key.
**Jangan tambahkan header custom (terutama `User-Agent`)** pada request ke
LRCLIB, karena itu memicu CORS preflight yang mereka tolak (lihat komentar
di `fetchLyricsForTrack()`).

## Mitigasi Ketergantungan API Pihak Ketiga

Aplikasi ini bergantung pada 3 layanan eksternal gratis (Jamendo, YouTube Data
API, LRCLIB) yang tidak dikelola sendiri. Mitigasi yang sudah diterapkan:

- **Peringatan kuota YouTube dini** — `recordYoutubeApiUsage()` /
  `getYoutubeQuotaEstimate()` di `app-core.js` melacak perkiraan pemakaian
  kuota harian (10.000 unit/hari, 1 pencarian = 100 unit) secara lokal di
  browser, dan `runSearch()` di `app-api.js` menampilkan toast peringatan
  begitu pemakaian mencapai 80%. **Catatan jujur**: ini cuma estimasi
  berdasarkan pemakaian di browser INI saja — kalau API key yang sama dipakai
  di banyak perangkat/aplikasi lain, angka real di sisi Google bisa beda.
- **Cek status layanan manual** — tombol "Cek Status Sekarang" di Pengaturan
  (`checkServiceStatus()` di `app-ui.js`) mengecek Jamendo & LRCLIB atas
  permintaan user, BUKAN otomatis saat app dibuka (supaya tidak memboroskan
  kuota tanpa perlu). YouTube sengaja dikecualikan dari cek ini karena
  `search.list` berbayar kuota tinggi.
- **Error server vs "tidak ditemukan" dibedakan** — `fetchLyricsForTrack()` di
  `app-player.js` membedakan LRCLIB yang benar-benar down (`serverError: true`,
  HTTP 5xx) dari lagu yang memang tidak ada di database mereka (`notFound`),
  supaya user tidak salah paham penyebabnya.
- **Retry otomatis untuk cloud sync** (lihat bagian "Akun, Backup &
  Sinkronisasi") — walau ini soal Supabase bukan API musik, prinsipnya sama:
  bedakan gangguan jaringan sementara dari error permanen.

### Rencana Cadangan Kalau Salah Satu Layanan Berhenti Beroperasi

Ini **belum** diimplementasikan (butuh keputusan produk, bukan cuma kode),
tapi titik gantinya sudah jelas kalau suatu saat dibutuhkan:

| Layanan | Titik ganti di kode | Alternatif yang pernah dipertimbangkan |
|---|---|---|
| Jamendo | `jamendoRequest()` di `app-api.js` | Audius, Free Music Archive |
| YouTube Data API | `searchYouTube()` di `app-api.js` | Tidak ada alternatif API resmi setara untuk katalog mainstream — kalau ini mati, fitur "Mainstream" kemungkinan harus dihapus, bukan diganti |
| LRCLIB | `lrclibSearch()` di `app-player.js` | Musixmatch (berbayar/butuh partnership), Genius (tidak ada endpoint lirik tersinkron publik) |

## Catatan Kritis: Batasan `node --check` & ESLint

Ditemukan (dan diperbaiki) **2 bug yang lolos dari `node --check` DAN dari
`tests/verify-module-graph.mjs`** — dua lapis validasi yang selama ini
dianggap cukup:

1. Tanda kurung `}` yang salah tempat (`};` alih-alih `});`) saat menutup
   sebuah `addEventListener` callback. Ini **tetap menghasilkan JS yang
   sintaksnya valid** (makanya `node --check` tidak protes), tapi struktur
   nesting-nya salah.
2. **Lebih serius**: `ensureEqNodes()`/`ensureLimiter()`/
   `updateLoudnessNormalization()` di `app-ui.js` memakai variabel `analyser`
   yang di-*export* dari `app-player.js`, tapi **tidak pernah di-*import*** —
   dan panel lirik sinkron di `app-player.js` memakai `escapeHtml()` dari
   `app-core.js` tanpa mengimpornya juga. Keduanya akan memicu
   `ReferenceError` **persis saat fungsinya benar-benar dipanggil** di
   browser (equalizer digeser, lirik ditampilkan) — tapi lolos dari
   `verify-module-graph.mjs` karena tes itu cuma memverifikasi resolusi
   `import`/`export` di *level modul* (linking), bukan menjalankan isi
   setiap fungsi satu per satu.

**Solusinya**: **ESLint** ditambahkan (`eslint.config.js`, jalankan dengan
`npx eslint app-*.js`) sebagai lapis validasi ketiga. Beda dari 2 alat
sebelumnya, ESLint melakukan **analisis scope** — kalau ada variabel yang
dipakai tapi tidak pernah dideklarasikan/di-*import* di scope yang bisa
dijangkau, `no-undef` akan menangkapnya SEBELUM kode sempat dijalankan di
browser. Sekarang wajib dijalankan tiap sebelum push (juga otomatis di CI,
lihat `.github/workflows/tests.yml`):

```bash
npm install        # sekali saja, install ESLint dari package.json
npx eslint app-*.js
```

**Pelajaran untuk pengembangan lanjutan**: jangan pernah menganggap
"`node --check` lolos" = "kode ini aman". Selalu jalankan ketiga lapis
validasi (syntax check → ESLint → module graph resolution) sebelum yakin
sebuah perubahan aman, terutama setelah mengedit `import`/`export` atau
memindahkan fungsi antar file.

## Catatan Perbaikan Penting (Service Worker & Offline)

Ditemukan 2 bug nyata di `sw.js` saat audit menyeluruh:

1. **App shell offline tidak lengkap** — sebelumnya hanya `index.html`, `manifest.json`,
   dan ikon yang di-cache; file `style.css` dan 6 file JS modular sengaja TIDAK
   dimasukkan (supaya selalu dapat versi terbaru). Konsekuensinya: kalau perangkat
   benar-benar offline, `index.html` termuat dari cache tapi seluruh JS/CSS gagal
   dimuat — aplikasi jadi blank, bertentangan dengan tujuan PWA. Sekarang semua
   file shell di-cache dengan strategi *stale-while-revalidate* (tetap dapat
   update terbaru saat online, tapi ada fallback penuh saat offline).
2. **Bug pencocokan `isShellRequest()`** — entri `'./'` di `SHELL_FILES`, setelah
   diproses `.replace('./', '')`, menghasilkan **string kosong**, dan
   `pathname.endsWith('')` selalu `true` untuk string apa pun. Akibatnya fungsi
   ini salah mengembalikan `true` untuk SEMUA request (termasuk thumbnail lagu
   dan panggilan API Jamendo/YouTube), bukan cuma file shell — berarti strategi
   cache-first untuk gambar dan network-first untuk API selama ini tidak pernah
   benar-benar jalan seperti yang dimaksud. Sudah diperbaiki dengan memisahkan
   pengecekan root path dari pengecekan endsWith umum, dan diverifikasi lewat
   simulasi 9 skenario request berbeda (lihat commit terkait).

## Putar Berikutnya (Play Next)

Beda dari "Tambah ke Antrean" (selalu ke paling akhir), tombol ini
(`playNextInQueue()` di `app-ui.js`) menyelipkan lagu **tepat setelah** lagu
yang sedang diputar. Kalau lagunya sudah ada di posisi lain dalam antrean,
dipindah (bukan digandakan). Cuma tersedia di tampilan daftar/baris (row-item)
— tidak di kartu grid karena keempat sudut kartu sudah dipakai badge/tombol
lain.

## Loudness Normalization (Automatic Gain Control)

**Bukan** true LUFS normalization (itu butuh decode seluruh file dulu sebelum
diputar — mahal untuk streaming, apalagi Jamendo/YouTube tidak menyediakan
data loudness pre-computed). Sebagai gantinya dipakai AGC (Automatic Gain
Control) real-time: `updateLoudnessNormalization()` di `app-ui.js` mengukur
RMS dari `analyser.getByteTimeDomainData()` tiap 300ms, lalu menyesuaikan
`normalizationGain` (GainNode baru di rantai audio, antara treble filter dan
limiter) secara halus lewat `setTargetAtTime()` — bukan lompatan tiba-tiba
yang kedengaran seperti glitch.

Detail teknis penting:
- Target RMS (0.18) dan batas gain (0.6x–2.2x) adalah hasil coba-coba,
  bukan standar industri resmi — kalau terasa kurang pas, sesuaikan konstanta
  `NORMALIZATION_TARGET_RMS`/`NORMALIZATION_MIN_GAIN`/`NORMALIZATION_MAX_GAIN`
  di `app-ui.js`.
- Bagian nyaris hening (RMS < 0.01, mis. intro lagu) SENGAJA diabaikan —
  kalau tidak, gain akan melonjak ekstrem cuma karena sesaat sepi.
- Hanya berlaku untuk sumber Jamendo (native `<audio>`) — YouTube tidak bisa
  dianalisa Web Audio API karena beda origin (batasan browser, bukan bug).
- Toggle on/off ada di Pengaturan. Saat dimatikan, gain dikembalikan ke 1.0
  (netral) secara halus, bukan macet di nilai terakhir.

## Sleep Timer

Tombol jam pasir di player bar kanan (`#sleepTimerBtn`) membuka menu pilihan
15/30/45/60 menit. Implementasi di `app-player.js` (`startSleepTimer()`,
`updateSleepTimerUi()`) — pakai `setInterval` sederhana yang mengecek
`state.sleepTimerEndsAt` (timestamp absolut, bukan hitung mundur relatif,
supaya tetap akurat walau tab browser sempat di-throttle saat di-background).
Begitu waktu habis, `playerPause()` dipanggil otomatis dan timer reset sendiri.

## Diagnostik & Error Monitoring

Bukan pengganti layanan seperti Sentry (itu butuh akun pihak ketiga
berbayar/berkuota), tapi tetap nyata berguna: `app-core.js` memasang
`window.addEventListener('error', ...)` dan `unhandledrejection` sedini
mungkin (saat modul pertama dimuat, sebelum modul lain sempat jalan), lalu
menyimpan 30 error terakhir ke localStorage (ring-buffer, otomatis membuang
yang lama). Pengguna bisa lihat & salin log ini dari halaman **Pengaturan →
Diagnostik** — kalau ada yang lapor "aplikasinya error", minta mereka salin
log ini, jauh lebih membantu daripada laporan tanpa detail.

## Testing

Ada 2 lapis validasi sekarang:

1. **Otomatis lewat CI** (`.github/workflows/tests.yml`) — jalan sendiri di
   GitHub Actions setiap push/PR ke `main`/`master`: cek sintaks tiap file JS,
   cek id HTML duplikat, jalankan `logic-tests.js`, validasi `manifest.json`
   dan `sw.js`. Kalau ada yang merah di tab "Actions" GitHub, jangan di-merge
   dulu.
2. **Manual sebelum push** (opsional tapi disarankan tetap dijalankan lokal):

```bash
# 1. Cek sintaks tiap file JS modular
node --check app-core.js
node --check supabase-config.js
node --check app-player.js
node --check app-api.js
node --check app-ui.js
node --check app-auth.js
node --check sw.js

# 2. Verifikasi seluruh import/export antar modul benar-benar ter-resolve
#    (langkah paling penting kalau habis mengubah import/export apa pun)
node tests/verify-module-graph.mjs

# 3. Cek tidak ada id HTML duplikat
node -e "
const fs = require('fs');
const content = fs.readFileSync('index.html', 'utf8');
const ids = [...content.matchAll(/id=\"([a-zA-Z0-9_-]+)\"/g)].map(m => m[1]);
const counts = {};
ids.forEach(id => counts[id] = (counts[id]||0)+1);
console.log(Object.entries(counts).filter(([k,v]) => v > 1));
"

# 4. Jalankan unit test fungsi-fungsi murni (parsing LRC, mapping Jamendo, dll)
node logic-tests.js

# 5. Tes file benar-benar bisa diakses lewat server (bukan cuma file://,
#    ES module butuh HTTP/HTTPS, tidak akan jalan dibuka langsung sebagai file://)
python3 -m http.server 8000
# lalu buka http://localhost:8000/index.html
```

## Batasan yang Diketahui (Jangan Kaget)

- Akun & cloud sync sekarang **sungguhan** (Supabase Auth + Postgres, bukan
  lagi jsonbin.io pihak ketiga tanpa akun) — tapi tetap butuh 1 langkah setup
  manual dari developer (project Supabase gratis + isi `supabase-config.js`),
  karena situs ini statis dan tidak bisa membuat infrastruktur cloud sendiri
  secara otomatis. Sebelum dikonfigurasi, fitur ini nonaktif dengan aman.
- Rekomendasi musik (Mode Radio) memakai *scoring* multi-faktor berbobot
  (kecocokan artis/tag + profil selera dari riwayat & lagu disukai) — bukan
  machine learning sungguhan, karena situs statis ini tidak punya server
  untuk menjalankan model. Lihat `buildTasteProfile()` dan `scoreCandidate()`
  di `app-ui.js`.
- **[SUDAH DIBENAHI]** File JS sekarang ES module sungguhan (`import`/`export`,
  lihat bagian "Modularisasi" di atas) — sebelumnya sempat jadi script global
  biasa karena khawatir soal `onclick` inline, tapi ternyata cuma ada 1 titik
  yang bergantung scope global (sudah diganti ke `data-action` + event
  delegation) sehingga migrasi penuh jadi memungkinkan tanpa mengubah
  perilaku aplikasi. Belum ada build step (Vite/esbuild) — untuk proyek
  sekecil ini belum benar-benar dibutuhkan, tapi kalau nanti mau tree-shaking
  atau minifikasi otomatis, itu langkah alami berikutnya.
- API key Jamendo/YouTube masih disimpan & dipakai di sisi client
  (localStorage + dikirim langsung dari browser ke API masing-masing) —
  ini **keputusan desain yang disengaja**, bukan kelemahan yang belum
  sempat dibenahi. Alasannya: setiap pengguna membawa API key miliknya
  sendiri (bukan key milik developer yang ditanam ke kode), jadi tidak ada
  "rahasia" yang perlu disembunyikan dari pengguna itu sendiri — memproxikan
  key milik pengguna lewat server developer justru tidak menambah keamanan
  apa pun (key itu tetap berasal dari input pengguna tiap request), dan
  malah menambah titik kegagalan baru serta biaya infrastruktur. Proxy
  server (mis. Supabase Edge Functions) baru benar-benar diperlukan kalau
  suatu saat arsitekturnya berubah jadi "1 API key milik developer dipakai
  bersama semua pengguna" — pola yang justru sebaiknya dihindari di sini
  karena akan membuat kuota API cepat habis dipakai bersama-sama.
- Belum ada monitoring error tingkat produksi seperti Sentry — sebagai
  gantinya ada sistem diagnostik ringan berbasis localStorage (lihat bagian
  "Diagnostik & Error Monitoring" di atas), cukup untuk debugging personal
  tapi tidak memberi visibilitas real-time ke developer kalau pengguna lain
  mengalami error (developer harus minta pengguna salin & kirim log-nya
  secara manual).
- Belum pernah diuji oleh manusia sungguhan di berbagai device/browser nyata
  — semua validasi di atas (sintaks, resolusi module, unit test) dijalankan
  otomatis lewat kode, bukan pengujian penggunaan nyata. Ini batasan paling
  penting yang tersisa dan tidak bisa diselesaikan lewat coding lebih lanjut.

