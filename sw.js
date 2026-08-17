/* SoundWave Service Worker — offline-first app shell + strategi caching bertingkat
   v7: PERBAIKAN BUG BESAR — fitur "Unduh untuk offline" (toggleDownload di
   app-ui.js) menulis ke cache 'soundwave-downloads', tapi SEBELUM versi ini
   tidak ada satu pun kode yang membaca cache tersebut kembali — request audio
   dibiarkan lewat murni ke network tanpa penanganan sama sekali. Akibatnya
   fitur unduh offline SECARA FUNGSIONAL TIDAK BERGUNA (menyimpan data yang
   tidak pernah dipakai). Sekarang request audio (`isAudioStreamRequest`)
   ditangani: coba network dulu, fallback ke cache unduhan kalau gagal/offline.

   v6: perbaikan cacheFirst() untuk gambar — sebelumnya (v5) kegagalan fetch
   gambar dibungkus jadi Response kosong buatan sendiri (status 503) yang
   TIDAK SELALU memicu onerror <img> secara konsisten, membuat fallback ikon
   bisa gagal terpasang. Sekarang error dibiarkan lolos apa adanya. */

const SHELL_CACHE = 'soundwave-shell-v7';
const IMAGE_CACHE = 'soundwave-images-v7';
const API_CACHE = 'soundwave-api-v7';
const CURRENT_CACHES = [SHELL_CACHE, IMAGE_CACHE, API_CACHE];

const SHELL_FILES = [
  './', './index.html', './manifest.json', './style.css',
  './app-core.js', './supabase-config.js', './app-player.js',
  './app-api.js', './app-auth.js', './app-ui.js',
  './icon-48.png', './icon-72.png', './icon-96.png', './icon-128.png',
  './icon-144.png', './icon-152.png', './icon-192.png', './icon-384.png', './icon-512.png',
  './icon-maskable-192.png', './icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((c) => c.addAll(SHELL_FILES))
      .catch((err) => console.warn('[SW] Gagal cache shell awal:', err))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => !CURRENT_CACHES.includes(k)).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

function isShellRequest(url) {
  // PERBAIKAN BUG: entri './' yang di-replace('./','') menghasilkan STRING KOSONG,
  // dan endsWith('') selalu TRUE untuk string apa pun — akibatnya SEBELUM perbaikan
  // ini, isShellRequest() salah mengembalikan true untuk SEMUA request (termasuk
  // thumbnail lagu & panggilan API), bukan cuma file shell. Root path '/' sekarang
  // dicek terpisah, dan entri './' dikecualikan dari pengecekan endsWith umum.
  if (url.pathname === '/' || url.pathname.endsWith('/index.html')) return true;
  return SHELL_FILES.some((f) => f !== './' && url.pathname.endsWith(f.replace('./', '')));
}
function isImageRequest(req, url) {
  return req.destination === 'image' || /\.(png|jpe?g|webp|gif|svg)$/i.test(url.pathname);
}
function isExternalApiRequest(url) {
  return /jamendo\.com|googleapis\.com|lrclib\.net|jsonbin\.io|supabase\.co/i.test(url.hostname);
}

// Shell: stale-while-revalidate — langsung sajikan dari cache (cepat, jalan offline),
// sambil diam-diam update cache dari network untuk kunjungan berikutnya.
async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const networkFetch = fetch(request)
    .then((res) => { if (res && res.ok) cache.put(request, res.clone()); return res; })
    .catch(() => null);
  return cached || networkFetch || new Response('Offline dan belum ada cache.', { status: 503 });
}

// Gambar/thumbnail: cache-first — hemat kuota & cepat, thumbnail jarang berubah.
async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const res = await fetch(request);
    if (res && res.ok) cache.put(request, res.clone());
    return res;
  } catch (err) {
    // PERBAIKAN BUG: sebelumnya di sini mengembalikan `new Response('', { status: 503 })`
    // buatan sendiri kalau fetch gambar gagal DAN belum ada cache. Response kosong
    // seperti itu, saat dipakai sebagai <img src>, TIDAK SELALU memicu event `onerror`
    // di semua browser secara konsisten (beda dari kegagalan fetch asli/network error
    // yang PASTI memicu onerror) — akibatnya fallback ikon di app-ui.js (`onerror="this.
    // src='/icon-192.png'"`) bisa saja tidak pernah terpanggil, dan gambar tetap blank
    // permanen tanpa fallback apa pun. Sekarang error asli dibiarkan lolos apa adanya
    // (throw ulang) supaya browser menangani kegagalan gambar dengan cara BAWAAN yang
    // konsisten memicu onerror, persis seperti gambar biasa yang gagal dimuat.
    if (cached) return cached;
    throw err;
  }
}

// API eksternal (Jamendo/YouTube/LRCLIB/sync): network-first — data harus selalu segar,
// tapi kalau offline, fallback ke cache terakhir supaya app tidak blank total.
async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(request);
    if (res && res.ok && request.method === 'GET') cache.put(request, res.clone());
    return res;
  } catch (err) {
    const cached = await cache.match(request);
    if (cached) return cached;
    return new Response(JSON.stringify({ offline: true, error: 'Tidak ada koneksi dan belum ada data tersimpan.' }), {
      status: 503, headers: { 'Content-Type': 'application/json' }
    });
  }
}

// Audio stream: coba jaringan dulu (selalu utamakan versi live/fresh), TAPI kalau
// gagal (offline atau network error), coba cari di cache 'soundwave-downloads' —
// cache KHUSUS yang diisi user secara SENGAJA lewat tombol "Unduh untuk offline"
// (lihat toggleDownload() di app-ui.js). PERBAIKAN BUG BESAR: sebelumnya audio
// request TIDAK DITANGANI SAMA SEKALI di sini (dibiarkan lewat network murni) —
// akibatnya cache 'soundwave-downloads' DITULIS oleh tombol unduh tapi TIDAK
// PERNAH DIBACA KEMBALI oleh siapa pun, membuat seluruh fitur "unduh offline"
// secara fungsional tidak berguna sama sekali (user menyimpan data yang tidak
// pernah benar-benar dipakai untuk memutar musik offline). Ini TIDAK menyimpan
// audio SECARA OTOMATIS untuk semua lagu yang diputar (itu akan memboroskan
// storage device tanpa kendali) — cuma membaca cache yang SUDAH ada dari unduhan
// eksplisit user, sesuai desain awal fitur ini.
async function audioWithDownloadFallback(request) {
  try {
    const res = await fetch(request);
    if (res && res.ok) return res;
  } catch (err) {
    // gagal jaringan (kemungkinan besar offline) — lanjut ke pengecekan cache di bawah
  }
  const downloadCache = await caches.open('soundwave-downloads');
  const cached = await downloadCache.match(request);
  if (cached) return cached;
  return new Response('', { status: 503 });
}

function isAudioStreamRequest(request) {
  // `request.destination === 'audio'` adalah cara STANDAR & andal browser menandai
  // request yang berasal dari elemen <audio>, tidak bergantung pola URL tertentu
  // (jadi otomatis berlaku untuk Jamendo maupun sumber audio lain di masa depan).
  return request.destination === 'audio';
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return; // biarkan POST/PUT (mis. sync) langsung ke network, tidak di-cache
  const url = new URL(request.url);

  if (isShellRequest(url)) {
    event.respondWith(staleWhileRevalidate(request, SHELL_CACHE));
  } else if (isImageRequest(request, url)) {
    event.respondWith(cacheFirst(request, IMAGE_CACHE));
  } else if (isExternalApiRequest(url)) {
    event.respondWith(networkFirst(request, API_CACHE));
  } else if (isAudioStreamRequest(request)) {
    event.respondWith(audioWithDownloadFallback(request));
  }
  // Selain kasus di atas (request lain yang tidak cocok kategori mana pun):
  // biarkan lewat apa adanya tanpa campur tangan service worker.
});
