/* ================================================================
   APP-CORE.JS — Fondasi bersama, TIDAK BOLEH import dari file app-*
   lain mana pun. Semua modul lain (player, api, ui, auth) boleh import
   dari sini, tapi file ini sendiri harus tetap 100% berdiri sendiri.

   Kenapa file ini ada: app-player, app-api, app-ui, app-auth saling
   butuh satu sama lain (player perlu update UI, UI perlu putar lagu,
   auth perlu update UI, dst) — circular dependency asli. ES module
   secara teknis mendukung circular import, TAPI gampang jadi rapuh
   (variabel `let`/`const` yang diimpor bisa "belum siap"/TDZ kalau
   diakses sebelum modul sumbernya selesai dievaluasi).

   Solusinya di sini: (1) apa pun yang benar-benar tanpa dependensi
   (state, util murni) dipindah ke sini supaya tidak ada lagi cycle
   untuk hal-hal itu; (2) untuk pemanggilan lintas modul yang memang
   perlu 2 arah (mis. player memicu render ulang UI, UI memicu aksi
   auth), dipakai pola "hook registry" (uiHooks) alih-alih import
   langsung — jadi tidak ada modul yang secara statis import modul
   lain yang balik mengimpor dirinya.
   ================================================================ */

/* ---------- STATE GLOBAL ---------- */
export const state = {
  // `apiKey`/`ytApiKey` (BYOK, disimpan di localStorage) SUDAH DIHAPUS dari state
  // ini — migrasi backend (lihat app-api.js) memindahkan seluruh kepemilikan API
  // key ke environment variable server. Frontend tidak pernah lagi menyimpan atau
  // mengirim API key apa pun.
  activeSource: 'jamendo',
  view: 'home',
  activeGenre: '',
  queue: [],
  queueIndex: -1,
  liked: JSON.parse(localStorage.getItem('soundwave_liked') || '[]'),
  playlists: JSON.parse(localStorage.getItem('soundwave_playlists') || 'null') || [
    { id: 'p1', name: 'Favorit Perjalanan', tracks: [] },
    { id: 'p2', name: 'Fokus Kerja', tracks: [] }
  ],
  isPlaying: false,
  shuffle: false,
  repeat: false,
  volume: 70,
  searchResults: [],
  searching: false,
  searchQuery: '',
  searchOffset: 0,
  searchNextPageToken: null,
  searchHasMore: false,
  searchLoadMoreError: null,
  // Hasil YouTube MENTAH (belum difilter/disortir audioOnly) dari pencarian aktif —
  // dipakai supaya toggle "Audio Only" bisa re-derive tampilan tanpa request baru
  // (lihat applyAudioOnlyDisplay & audioOnlyCheckbox handler di app-api.js).
  searchRawYoutubeResults: [],
  lyrics: { lines: [], loading: false, notFound: false, serverError: false, forTrackId: null, isPlainOnly: false },
  history: JSON.parse(localStorage.getItem('soundwave_history') || '[]'),
  theme: localStorage.getItem('soundwave_theme') || 'dark',
  eq: JSON.parse(localStorage.getItem('soundwave_eq') || 'null') || { bass: 0, treble: 0 },
  crossfadeSec: parseInt(localStorage.getItem('soundwave_crossfade_sec') || '4', 10),
  loudnessNormalization: localStorage.getItem('soundwave_loudness_norm') !== 'false', // default: aktif
  sleepTimerEndsAt: null, // timestamp ms kapan sleep timer akan mematikan musik, null = tidak aktif
  downloaded: JSON.parse(localStorage.getItem('soundwave_downloaded_meta') || '[]'),
  radioMode: false, radioSeed: null,
  searchFilters: { duration: '', tags: '' },
  audioOnlyFilter: localStorage.getItem('soundwave_audio_only') !== 'false' // default: aktif
};

/* ---------- DAFTAR GENRE (dipakai UI untuk pill filter & radio mode) ---------- */
export const genres = ['pop','rock','electronic','jazz','acoustic','hiphop','ambient','folk','classical','metal'];

/* ---------- UTIL MURNI (tidak menyentuh DOM, tidak bergantung modul lain) ---------- */
export function persist(){
  localStorage.setItem('soundwave_liked', JSON.stringify(state.liked));
  localStorage.setItem('soundwave_playlists', JSON.stringify(state.playlists));
  // Tandai ada perubahan lokal yang belum di-upload ke cloud — dibaca oleh
  // app-auth.js (isLocalDataDirty) sebelum menimpa data lokal saat "Muat dari
  // Cloud" ditekan, supaya user diperingatkan dulu kalau ada perubahan yang
  // belum tersimpan. Ditulis langsung di sini (bukan import dari app-auth)
  // supaya app-core.js tetap tanpa dependensi ke modul lain mana pun.
  localStorage.setItem('soundwave_local_dirty', 'true');
}

export function escapeHtml(s){
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

export function fmtTime(s){
  s = Math.floor(s || 0);
  const m = Math.floor(s/60), sec = s%60;
  return m + ':' + String(sec).padStart(2,'0');
}

/* ---------- HOOK REGISTRY ----------
   Dipakai modul mana pun yang perlu "memanggil balik" ke app-ui.js
   (render, renderQueueView, dst) tanpa harus import app-ui.js secara
   statis (yang akan bikin circular import). app-ui.js WAJIB memanggil
   registerUIHooks({...}) sekali di dekat akhir filenya sendiri, sesudah
   semua fungsi yang didaftarkan sudah didefinisikan.

   Semua hook di sini HANYA boleh dipanggil dari dalam fungsi/event
   handler (bukan di top-level modul manapun saat load pertama kali),
   supaya urutan pemuatan script tidak jadi masalah — sudah diverifikasi
   manual untuk seluruh pemakaian saat migrasi ini dibuat. */
export const uiHooks = {
  render: null,
  renderQueueView: null,
  renderGenrePills: null,
  renderPlaylistSidebar: null,
  renderSettings: null,
  ensureEqNodes: null,
  fetchRelatedForTrack: null,
  radioFetchMore: null,
  applyBackupData: null,
  showToast: null,
  setActiveNav: null,
  updateLoudnessNormalization: null,
};
export function registerUIHooks(hooks){
  Object.assign(uiHooks, hooks);
}

/* ================================================================
   DIAGNOSTIK & ERROR MONITORING RINGAN
   Bukan pengganti Sentry/dsb (itu butuh akun pihak ketiga + kuota),
   tapi tetap berguna nyata: menangkap error JS & promise rejection
   yang tidak tertangani, disimpan sebagai ring-buffer di localStorage
   (maks 30 entri terbaru, supaya tidak membengkak). Pengguna bisa
   lihat & salin log ini dari halaman Pengaturan kalau melapor bug —
   jauh lebih membantu daripada "aplikasinya eror, gatau kenapa".
   ================================================================ */
const ERROR_LOG_KEY = 'soundwave_error_log';
const ERROR_LOG_MAX = 30;

export function logDiagnosticError(info){
  try{
    const log = JSON.parse(localStorage.getItem(ERROR_LOG_KEY) || '[]');
    log.unshift({
      time: new Date().toISOString(),
      message: info.message || String(info),
      source: info.source || '',
      line: info.lineno || null,
      stack: (info.stack || '').split('\n').slice(0, 5).join('\n'),
      view: (typeof state !== 'undefined' && state.view) || '',
      userAgent: (typeof navigator !== 'undefined' && navigator.userAgent) || ''
    });
    localStorage.setItem(ERROR_LOG_KEY, JSON.stringify(log.slice(0, ERROR_LOG_MAX)));
  }catch(e){ /* logging tidak boleh sampai bikin error baru */ }
}

export function getDiagnosticLog(){
  try{ return JSON.parse(localStorage.getItem(ERROR_LOG_KEY) || '[]'); }
  catch(e){ return []; }
}

export function clearDiagnosticLog(){
  localStorage.removeItem(ERROR_LOG_KEY);
}

// Pasang sekali di sini (bukan di app-ui.js) supaya menangkap error SEDINI
// mungkin — bahkan kalau errornya terjadi sebelum app-ui.js sempat dimuat.
window.addEventListener('error', (e) => {
  logDiagnosticError({ message: e.message, source: e.filename, lineno: e.lineno, stack: e.error && e.error.stack });
});
window.addEventListener('unhandledrejection', (e) => {
  const reason = e.reason;
  logDiagnosticError({
    message: 'Promise ditolak tanpa ditangani: ' + (reason && reason.message ? reason.message : String(reason)),
    stack: reason && reason.stack
  });
});

/* ================================================================
   PELACAKAN KUOTA API — DIPINDAH KE BACKEND.
   Fungsi `recordYoutubeApiUsage`/`getYoutubeQuotaEstimate`/
   `checkYoutubeQuotaWarningTier` yang dulu ada di sini (berbasis
   localStorage PER-BROWSER) sudah dihapus dari frontend sepenuhnya.

   ALASAN: sejak migrasi ke backend (lihat app-api.js & netlify/functions/
   search.js), API key YouTube adalah 1 key BERSAMA milik server, bukan
   lagi key pribadi tiap user (BYOK). Kalau tracker kuota tetap di
   localStorage per-browser, SETIAP device akan mengira dia py budget
   sendiri 10.000 unit — padahal semua device memakai 1 kuota yang sama.
   Tracker yang benar HARUS ada di tempat yang dibagi bersama juga,
   yaitu server (lihat netlify/functions/lib/quotaTracker.js, yang
   memakai Redis/in-memory cache backend, BUKAN localStorage).

   Frontend sekarang cuma MENAMPILKAN `quotaWarning` yang dikirim balik
   oleh backend di respons /api/search (lihat runSearch() di app-api.js),
   tidak menghitung apa pun sendiri lagi.
   ================================================================ */
