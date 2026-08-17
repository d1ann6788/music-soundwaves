/* ================= IMPORT ================= */
import { state, genres, persist, escapeHtml, uiHooks } from './app-core.js';

/* ================================================================
   MIGRASI KE BACKEND (PRIORITAS 1) — RINGKASAN PERUBAHAN BESAR DI FILE INI
   ================================================================
   SEBELUM: file ini fetch LANGSUNG ke googleapis.com & api.jamendo.com
   dari browser, dengan API key milik masing-masing user (BYOK) yang
   disimpan di localStorage.

   SEKARANG: satu-satunya endpoint yang dipanggil file ini adalah
   backend milik kita sendiri (`/api/search`, lihat netlify.toml +
   netlify/functions/search.js). Backend itu yang menyimpan API key
   YouTube/Jamendo (di environment variable server), memanggil provider
   yang sesuai, menyimpan ke cache Redis bersama, mencatat kuota
   bersama, dan menerapkan rate limit per-IP. Frontend tidak pernah lagi
   menyentuh API key APA PUN.

   CATATAN JUJUR SOAL TRADE-OFF (sudah dibahas di audit sebelumnya, dan
   ini keputusan sadar yang diminta secara eksplisit): kuota YouTube
   sekarang DIBAGI BERSAMA oleh seluruh pengguna aplikasi (1 key server),
   bukan lagi per-user seperti BYOK. Ini berarti 10.000 unit/hari harus
   cukup untuk SEMUA orang, bukan 10.000 unit/hari PER orang. Cache
   agresif (TTL 6 jam) + rate limiting di backend adalah mitigasi utama
   supaya ini tetap masuk akal di skala menengah — lihat README-backend.md
   untuk strategi scaling lebih lanjut (key rotation, dsb) di skala besar.
   ================================================================ */

// Base path backend — pakai redirect bersih /api/* dari netlify.toml,
// bukan /.netlify/functions/* langsung, supaya gampang diganti kalau
// backend-nya nanti pindah platform (Cloudflare Workers, dst) tanpa
// mengubah kode frontend ini sama sekali.
const API_BASE = '/api';

/* ================================================================
   CACHE PENCARIAN SISI-CLIENT — PERSISTEN (localStorage) + IN-FLIGHT DEDUPE

   PENTING: ini BUKAN duplikat dari cache Redis di backend — dua-duanya
   punya tujuan berbeda dan SALING MELENGKAPI:
   - Cache backend (Redis): dibagi lintas SEMUA pengguna aplikasi,
     mengurangi panggilan ke YouTube/Jamendo API itu sendiri.
   - Cache client (di sini): per-BROWSER, mengurangi jumlah PANGGILAN
     KE BACKEND KITA SENDIRI — tetap penting untuk skalabilitas
     (PRIORITAS 6): tanpa ini, tiap toggle/reload akan memanggil
     Netlify Function lagi (biaya invocation + latency), walau
     ujung-ujungnya cache Redis backend yang akan menjawab. Cache
     client menghindari bahkan itu.
   ================================================================ */
const SEARCH_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 jam — samakan dengan TTL cache backend, supaya tidak ada guna menyimpan lebih lama di client daripada di server
const SEARCH_CACHE_MAX_ENTRIES = 150;
const SEARCH_CACHE_STORAGE_KEY = 'soundwave_search_cache_v2'; // v2: skema berubah (bukan lagi cache hasil YouTube/Jamendo mentah, tapi cache RESPONS BACKEND)

function loadPersistedCache(){
  try{
    const raw = JSON.parse(localStorage.getItem(SEARCH_CACHE_STORAGE_KEY) || '{}');
    const map = new Map();
    const now = Date.now();
    for(const [k, entry] of Object.entries(raw)){
      if(entry && entry.expiresAt > now) map.set(k, entry);
    }
    return map;
  }catch(e){ return new Map(); }
}
const searchCache = loadPersistedCache();

let persistDebounce = null;
function persistCacheToStorage(){
  clearTimeout(persistDebounce);
  persistDebounce = setTimeout(() => {
    try{
      localStorage.setItem(SEARCH_CACHE_STORAGE_KEY, JSON.stringify(Object.fromEntries(searchCache)));
    }catch(e){ /* localStorage penuh — cache tetap jalan di memori untuk sesi ini saja */ }
  }, 300);
}
function evictOldestIfNeeded(){
  if(searchCache.size <= SEARCH_CACHE_MAX_ENTRIES) return;
  const entries = [...searchCache.entries()].sort((a, b) => a[1].savedAt - b[1].savedAt);
  entries.slice(0, entries.length - SEARCH_CACHE_MAX_ENTRIES).forEach(([k]) => searchCache.delete(k));
}

export function normalizeSearchQuery(query){
  return String(query || '').trim().toLowerCase().replace(/\s+/g, ' ');
}
function buildSearchCacheKey(source, query, filters, pageKey){
  return JSON.stringify([source, normalizeSearchQuery(query), filters.duration || '', filters.tags || '', pageKey ?? '__first__']);
}
function getCachedSearch(key){
  const entry = searchCache.get(key);
  if(!entry) return null;
  if(Date.now() > entry.expiresAt){ searchCache.delete(key); persistCacheToStorage(); return null; }
  return entry.data;
}
function setCachedSearch(key, data){
  if(data && data.error) return; // jangan cache error — biarkan retry benar-benar coba lagi ke backend
  searchCache.set(key, { data, expiresAt: Date.now() + SEARCH_CACHE_TTL_MS, savedAt: Date.now() });
  evictOldestIfNeeded();
  persistCacheToStorage();
}

const inFlightRequests = new Map();
async function dedupeInFlight(key, fetcher){
  if(inFlightRequests.has(key)) return inFlightRequests.get(key);
  const promise = fetcher().finally(() => inFlightRequests.delete(key));
  inFlightRequests.set(key, promise);
  return promise;
}

/* ================================================================
   PEMANGGIL BACKEND — satu fungsi kecil ini menggantikan SELURUH
   `jamendoRequest()` + fetch langsung ke googleapis.com yang dulu ada
   di file ini. Semua detail provider (endpoint YouTube vs Jamendo,
   API key, parameter spesifik tiap provider) sekarang jadi urusan
   backend sepenuhnya — frontend cuma tahu "panggil /api/search dengan
   parameter generik ini", titik.
   ================================================================ */
async function callSearchBackend({ source, query, duration, tags, pageToken }){
  const qs = new URLSearchParams({ source, q: query });
  if(duration) qs.set('duration', duration);
  if(tags) qs.set('tags', tags);
  if(pageToken !== undefined && pageToken !== null) qs.set('pageToken', String(pageToken));

  try{
    const res = await fetch(`${API_BASE}/search?${qs.toString()}`);
    const data = await res.json();
    if(!res.ok){
      // 429 dari backend berarti salah satu dari: rate limit per-IP terlampaui,
      // atau kuota YouTube bersama sudah habis — dua-duanya butuh pesan berbeda
      // dari error umum, jadi diteruskan apa adanya lewat `data.error`.
      return { error: data.error || `Backend mengembalikan status ${res.status}`, httpStatus: res.status, quotaExhausted: !!data.quotaExhausted };
    }
    return data;
  }catch(err){
    // fetch gagal total (backend down, tidak ada koneksi internet, dst)
    return { error: 'network', errorDetail: err.message };
  }
}

/* ================================================================
   jamendoRequest() — passthrough generik ke backend (/api/jamendo),
   dipakai app-ui.js untuk kebutuhan DI LUAR kolom pencarian utama:
   halaman artis (artist_name), lagu terkait, radio mode, dan ambil
   1 track by id (mis. shared link / lagu yang sudah di-like). SEBELUM
   migrasi, fungsi ini fetch LANGSUNG ke api.jamendo.com dengan
   `state.apiKey` milik user. Sekarang cuma memanggil backend kita
   sendiri — parameter apa pun yang diteruskan di sini otomatis
   di-allowlist ulang di sisi server (lihat netlify/functions/jamendo.js),
   jadi tetap aman walau dipanggil dengan objek params bebas dari sini.
   ================================================================ */
export async function jamendoRequest(params){
  const qs = new URLSearchParams(
    Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]))
  );
  try{
    const res = await fetch(`${API_BASE}/jamendo?${qs.toString()}`);
    const data = await res.json();
    if(!res.ok) return { error: data.error || `Backend mengembalikan status ${res.status}`, results: [] };
    return data;
  }catch(err){
    return { error: 'network', errorDetail: err.message, results: [] };
  }
}

async function searchJamendo(query, offset=0){
  const normQuery = normalizeSearchQuery(query);
  const cacheKey = buildSearchCacheKey('jamendo', normQuery, state.searchFilters, offset);
  const cached = getCachedSearch(cacheKey);
  if(cached) return cached;

  return dedupeInFlight(cacheKey, async () => {
    state.searching = true; uiHooks.render();
    const res = await callSearchBackend({
      source: 'jamendo', query: normQuery, duration: state.searchFilters.duration, tags: state.searchFilters.tags, pageToken: offset
    });
    state.searching = false;
    setCachedSearch(cacheKey, res);
    return res;
  });
}
export async function fetchByGenre(tag, limit=12){
  try{
    const res = await fetch(`${API_BASE}/browse?mode=genre&tag=${encodeURIComponent(tag)}&limit=${limit}`);
    const data = await res.json();
    if(!res.ok) return { error: data.error || 'Gagal memuat genre', results: [] };
    return data;
  }catch(err){
    return { error: 'network', errorDetail: err.message, results: [] };
  }
}
export async function fetchTrending(limit=12){
  try{
    const res = await fetch(`${API_BASE}/browse?mode=trending&limit=${limit}`);
    const data = await res.json();
    if(!res.ok) return { error: data.error || 'Gagal memuat trending', results: [] };
    return data;
  }catch(err){
    return { error: 'network', errorDetail: err.message, results: [] };
  }
}

/* ---- YouTube search — sekarang cuma pemanggil backend, tidak ada logika API YouTube tersisa di sini sama sekali ---- */

// Menerapkan filter/sortir "Audio Only" ke hasil MENTAH YouTube yang sudah
// dikembalikan backend. Tetap di CLIENT (bukan dipindah ke backend) karena ini
// murni preferensi TAMPILAN per-user, tidak mempengaruhi apa yang di-cache di
// backend — dan supaya toggle-nya tetap 100% tanpa request jaringan sama sekali
// (lihat handler audioOnlyCheckbox di bawah).
function applyAudioOnlyDisplay(rawResults, audioOnly){
  if(audioOnly) return rawResults.filter(t => t.isOfficialAudio);
  return rawResults.slice().sort((a, b) => (b.isOfficialAudio === true) - (a.isOfficialAudio === true));
}

async function searchYouTube(query, pageToken){
  const normQuery = normalizeSearchQuery(query);
  const cacheKey = buildSearchCacheKey('youtube', normQuery, state.searchFilters, pageToken);
  const cachedRaw = getCachedSearch(cacheKey);
  if(cachedRaw){
    if(cachedRaw.error) return cachedRaw;
    return { ...cachedRaw, results: applyAudioOnlyDisplay(cachedRaw.rawResults || cachedRaw.results, state.audioOnlyFilter) };
  }

  return dedupeInFlight(cacheKey, async () => {
    state.searching = true; uiHooks.render();
    const res = await callSearchBackend({
      source: 'youtube', query: normQuery, duration: state.searchFilters.duration, pageToken
    });
    state.searching = false;
    if(res.error) return res;

    // Backend mengembalikan `results` sebagai data MENTAH (belum difilter audioOnly,
    // itu memang tanggung jawab client — lihat komentar applyAudioOnlyDisplay di atas).
    const payload = { rawResults: res.results, nextPageToken: res.nextPageToken, hasMore: res.hasMore, quotaWarning: res.quotaWarning };
    setCachedSearch(cacheKey, payload);
    return { ...payload, results: applyAudioOnlyDisplay(res.results, state.audioOnlyFilter) };
  });
}

export async function runSearch(q, loadMore){
  state.view = 'search'; setActiveNav('search');
  if(!loadMore){
    state.searchQuery = q;
    state.searchOffset = 0;
    state.searchNextPageToken = null;
    state.searchHasMore = false;
    state.searchRawYoutubeResults = [];
  }
  const res = state.activeSource === 'youtube'
    ? await searchYouTube(q, loadMore ? state.searchNextPageToken : undefined)
    : await searchJamendo(q, loadMore ? state.searchOffset : 0);

  if(res.error){
    if(res.quotaExhausted){
      // Kasus khusus: kuota YouTube BERSAMA sudah habis untuk hari ini (bukan error
      // biasa) — pesan ini beda dari dulu (dulu: "key kamu habis, pasang key baru").
      // Sekarang user tidak bisa berbuat apa-apa selain pindah sumber atau menunggu.
      state.searchResults = { errorState:true, message: res.error, quotaExhausted: true, source: state.activeSource };
    } else if(loadMore && Array.isArray(state.searchResults) && state.searchResults.length > 0){
      state.searchLoadMoreError = res.error;
      uiHooks.showToast && uiHooks.showToast('Gagal memuat lebih banyak. Coba lagi.');
    } else {
      state.searchResults = { errorState:true, message: res.error, httpStatus: res.httpStatus, detail: res.errorDetail, source: state.activeSource };
    }
  } else {
    state.searchLoadMoreError = null;
    state.searchResults = (loadMore && Array.isArray(state.searchResults))
      ? [...state.searchResults, ...res.results]
      : res.results;
    state.searchHasMore = !!res.hasMore;
    state.searchOffset = state.searchOffset + res.results.length;
    state.searchNextPageToken = res.nextPageToken || null;
    if(res.rawResults){
      state.searchRawYoutubeResults = loadMore
        ? [...state.searchRawYoutubeResults, ...res.rawResults]
        : res.rawResults;
    }
  }

  // Peringatan kuota sekarang datang dari BACKEND (dihitung dari kuota bersama
  // di server), bukan dihitung sendiri oleh client dari localStorage lagi.
  if(res.quotaWarning){
    const { tier, remaining, percentUsed } = res.quotaWarning;
    const urgency = tier >= 95 ? 'Kuota nyaris habis!' : tier >= 80 ? 'Kuota mulai menipis.' : 'Sekadar info kuota:';
    uiHooks.showToast && uiHooks.showToast(
      `${urgency} Kuota YouTube bersama tersisa ~${remaining} unit hari ini (${percentUsed}% terpakai). Pertimbangkan pakai sumber Indie (Jamendo) kalau mau hemat.`
    );
  }
  uiHooks.render();
}

function updateFilterVisibility(hasQuery){
  const show = !!hasQuery;
  document.getElementById('searchFilters').style.display = show ? 'flex' : 'none';
  document.getElementById('filterTag').style.display = (show && state.activeSource === 'jamendo') ? '' : 'none';
  document.getElementById('audioOnlyWrap').style.display = (show && state.activeSource === 'youtube') ? 'flex' : 'none';
}

const MIN_QUERY_LENGTH = 2;

let searchDebounce = null;
document.getElementById('searchInput').addEventListener('input', function(){
  clearTimeout(searchDebounce);
  const q = this.value.trim();
  updateFilterVisibility(q);
  if(!q){ state.searchResults = []; if(state.view==='search') uiHooks.render(); return; }
  if(q.length < MIN_QUERY_LENGTH) return;
  searchDebounce = setTimeout(() => runSearch(q), 450);
});

function scheduleFilteredSearch(){
  clearTimeout(searchDebounce);
  const q = document.getElementById('searchInput').value.trim();
  if(!q || q.length < MIN_QUERY_LENGTH) return;
  searchDebounce = setTimeout(() => runSearch(q), 450);
}

document.querySelectorAll('.src-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    state.activeSource = btn.dataset.src;
    document.querySelectorAll('.src-btn').forEach(b => b.classList.toggle('active', b === btn));
    const q = document.getElementById('searchInput').value.trim();
    updateFilterVisibility(q);
    scheduleFilteredSearch();
  });
});
document.getElementById('filterDuration').addEventListener('change', function(){
  state.searchFilters.duration = this.value;
  scheduleFilteredSearch();
});
document.getElementById('filterTag').addEventListener('change', function(){
  state.searchFilters.tags = this.value;
  scheduleFilteredSearch();
});
const audioOnlyCheckbox = document.getElementById('audioOnlyFilter');
audioOnlyCheckbox.checked = state.audioOnlyFilter;
audioOnlyCheckbox.addEventListener('change', function(){
  state.audioOnlyFilter = this.checked;
  localStorage.setItem('soundwave_audio_only', String(this.checked));
  if(state.activeSource === 'youtube' && state.searchRawYoutubeResults.length){
    state.searchResults = applyAudioOnlyDisplay(state.searchRawYoutubeResults, state.audioOnlyFilter);
    if(state.view === 'search') uiHooks.render();
  }
});

/* ================================================================
   Bagian "API KEY" yang dulu ada di sini (input Jamendo/YouTube key,
   validasi, simpan ke localStorage, dan onboarding overlay) SUDAH
   DIHAPUS SELURUHNYA (PRIORITAS 1 & 4) — tidak ada lagi API key yang
   pernah menyentuh browser. Elemen HTML terkait juga sudah dihapus
   dari index.html.
   ================================================================ */

/* ================= NAV & GENRE ================= */
document.querySelectorAll('.nav-item[data-view]').forEach(btn => {
  btn.addEventListener('click', () => { state.view = btn.dataset.view; setActiveNav(btn.dataset.view); uiHooks.render(); });
});
export function setActiveNav(view){
  document.querySelectorAll('.nav-item[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
}
export function renderGenrePills(){
  const el = document.getElementById('genrePills');
  el.innerHTML = genres.map(g => `<div class="genre-pill ${state.activeGenre===g?'active':''}" data-genre="${g}">${g}</div>`).join('');
  el.querySelectorAll('.genre-pill').forEach(p => {
    p.onclick = () => {
      state.activeGenre = state.activeGenre === p.dataset.genre ? '' : p.dataset.genre;
      state.view = 'home'; setActiveNav('home'); renderGenrePills(); uiHooks.render();
    };
  });
}

document.getElementById('newPlaylistBtn').onclick = function(){
  const name = prompt('Nama playlist baru:');
  if(name && name.trim()){
    state.playlists.push({ id: 'p'+Date.now(), name: name.trim(), tracks: [] });
    persist(); renderPlaylistSidebar();
  }
};
export function renderPlaylistSidebar(){
  const el = document.getElementById('playlistList');
  el.innerHTML = state.playlists.map(p => `
    <div class="playlist-item" data-pid="${p.id}">
      <span>${escapeHtml(p.name)}</span>
      <span class="playlist-count">${p.tracks.length}</span>
      <button class="playlist-delete-btn" data-delete-pid="${p.id}" aria-label="Hapus playlist ${escapeHtml(p.name)}" title="Hapus playlist">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6h14z" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
    </div>
  `).join('');
  el.querySelectorAll('.playlist-item').forEach(item => {
    item.addEventListener('click', (e) => {
      if(e.target.closest('[data-delete-pid]')) return;
      state.view = 'playlist:' + item.dataset.pid; uiHooks.render();
    });
  });
  el.querySelectorAll('[data-delete-pid]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const p = state.playlists.find(x => x.id === btn.dataset.deletePid);
      if(!p) return;
      const confirmed = confirm(`Hapus playlist "${p.name}" beserta ${p.tracks.length} lagu di dalamnya?\n\nIni tidak bisa dibatalkan (kecuali kamu punya file backup).`);
      if(!confirmed) return;
      state.playlists = state.playlists.filter(x => x.id !== p.id);
      persist();
      renderPlaylistSidebar();
      if(state.view === 'playlist:' + p.id){ state.view = 'home'; setActiveNav('home'); }
      uiHooks.render();
      uiHooks.showToast && uiHooks.showToast(`Playlist "${p.name}" dihapus`);
    });
  });
}
