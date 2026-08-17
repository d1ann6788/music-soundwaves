/* ================= IMPORT ================= */
import { state, persist, escapeHtml, fmtTime, registerUIHooks, getDiagnosticLog, clearDiagnosticLog } from './app-core.js';
import {
  audioCtx, analyser, playNext, playPrev, playTrack, playerSeek, playerSetVolume, togglePlay
} from './app-player.js';
import {
  fetchByGenre, fetchTrending, jamendoRequest,
  renderGenrePills, renderPlaylistSidebar, setActiveNav, runSearch
} from './app-api.js';
import {
  currentUser, isSupabaseConfigured, pullCloudData, pushCloudData,
  signInEmail, signOutUser, signUpEmail, getLastSyncedAt, isLocalDataDirty
} from './app-auth.js';

/* ---- Ilustrasi minimal untuk empty-state (bukan cuma teks polos) ---- */
const EMPTY_STATE_ICONS = {
  heart: '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M32 54S10 40 10 24a12 12 0 0 1 22-6 12 12 0 0 1 22 6c0 16-22 30-22 30z"/></svg>',
  queue: '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="10" y="14" width="30" height="8" rx="2"/><rect x="10" y="28" width="30" height="8" rx="2"/><rect x="10" y="42" width="20" height="8" rx="2"/><circle cx="49" cy="46" r="7"/><path d="M49 42v8M45 46h8"/></svg>',
  playlist: '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20a4 4 0 0 1 4-4h20l6 6h10a4 4 0 0 1 4 4v22a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4z"/><circle cx="32" cy="36" r="6"/><path d="M38 30V20"/></svg>',
  history: '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="32" cy="34" r="20"/><path d="M32 22v12l9 6M24 8h16"/></svg>',
  download: '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M32 8v30M22 28l10 10 10-10"/><path d="M12 46v6a4 4 0 0 0 4 4h32a4 4 0 0 0 4-4v-6"/></svg>',
  search: '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="28" cy="28" r="16"/><path d="M40 40l14 14"/></svg>'
};
function emptyStateHTML(icon, title, desc){
  return `<div class="empty-state">
    <div class="empty-state-icon">${EMPTY_STATE_ICONS[icon] || EMPTY_STATE_ICONS.search}</div>
    <h3>${escapeHtml(title)}</h3>
    <p>${desc}</p>
  </div>`;
}

/* ================= RENDER ================= */
function renderQueueView(){ if(state.view === 'queue') render(); }

/* ---- Skeleton placeholder saat data masih dimuat — kesannya jauh lebih
   profesional dibanding sekadar teks "Memuat..." + spinner polos ---- */
function skeletonCardsHtml(count){
  return Array.from({length: count}).map(() => `
    <div class="skeleton-card">
      <div class="skeleton"></div>
      <div class="skeleton skeleton-line"></div>
      <div class="skeleton skeleton-line short"></div>
    </div>`).join('');
}
function skeletonRowsHtml(count){
  return Array.from({length: count}).map(() => `
    <div class="skeleton-row">
      <div></div>
      <div class="skeleton"></div>
      <div>
        <div class="skeleton skeleton-line"></div>
        <div class="skeleton skeleton-line short"></div>
      </div>
    </div>`).join('');
}

/* ================================================================
   PERBAIKAN BUG COVER ART (ditemukan setelah laporan user: cover
   Jamendo & YouTube sama-sama tidak muncul).

   Root cause: kalau `t.thumb` kebetulan `null`/`undefined` (mis. video
   YouTube yang field thumbnailnya tidak lengkap, atau track Jamendo
   tanpa cover art), template literal `${t.thumb}` MENULISKAN STRING
   HARFIAH "null"/"undefined" ke atribut src: `<img src="null">`.
   Browser mencoba load file bernama "null" (404), lalu onerror
   seharusnya fallback ke ikon default — TAPI fallback-nya pakai path
   RELATIF ('icon-192.png'), yang berisiko salah resolve tergantung
   base URL halaman saat itu. `safeThumb()` di bawah ini menutup celah
   ini dari 2 sisi sekaligus: (1) tidak pernah kirim string "null"
   secara harfiah ke HTML, (2) fallback pakai path ABSOLUT ('/icon-192.png').
   ================================================================ */
function safeThumb(t){
  return (t.thumb && t.thumb !== 'null' && t.thumb !== 'undefined') ? t.thumb : '/icon-192.png';
}

function trackCardHtml(t){
  return `
  <div class="track-card" data-id="${t.id}">
    <div class="thumb-wrap">
      <img src="${safeThumb(t)}" loading="lazy" alt="" onerror="this.onerror=null; this.src='/icon-192.png'">
      ${t.isOfficialAudio ? `<div class="official-audio-badge" title="Upload audio resmi dari label rekaman, bukan video klip"><svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="10"/></svg>Audio</div>` : ''}
      <div class="add-to-pl-btn" data-addpl-id="${t.id}" title="Tambah ke playlist">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 5v14M5 12h14" stroke-linecap="round"/></svg>
      </div>
      <div class="play-overlay"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></div>
    </div>
    <div class="t-title">${escapeHtml(t.title)}</div>
    <div class="t-sub artist-link" data-artist="${escapeHtml(t.channel)}">${escapeHtml(t.channel)}</div>
  </div>`;
}
function rowItemHtml(t, i, draggable){
  const isPlaying = state.queue[state.queueIndex] && state.queue[state.queueIndex].id === t.id;
  const isLiked = state.liked.some(x => x.id === t.id);
  const isDownloaded = state.downloaded.some(d => d.id === t.id);
  const canDownload = t.source !== 'youtube' && t.downloadUrl;
  return `
  <div class="row-item ${isPlaying?'playing':''}" data-id="${t.id}">
    ${draggable ? `<div class="drag-handle" title="Seret untuk atur ulang"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="8" cy="6" r="1.5"/><circle cx="8" cy="12" r="1.5"/><circle cx="8" cy="18" r="1.5"/><circle cx="16" cy="6" r="1.5"/><circle cx="16" cy="12" r="1.5"/><circle cx="16" cy="18" r="1.5"/></svg></div>` : `<div class="idx">${isPlaying ? '♪' : i+1}</div>`}
    <img src="${safeThumb(t)}" alt="" onerror="this.onerror=null; this.src='/icon-192.png'">
    <div><div class="r-title">${escapeHtml(t.title)}</div><div class="r-sub artist-link" data-artist="${escapeHtml(t.channel)}">${escapeHtml(t.channel)}</div></div>
    <div class="r-actions">
      ${canDownload ? `<button class="dl-btn ${isDownloaded?'done':''}" data-dl-id="${t.id}" title="${isDownloaded?'Tersimpan offline (klik untuk hapus)':'Unduh untuk offline'}">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>` : ''}
      <button class="share-btn" data-share-id="${t.id}" title="Bagikan">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>
      </button>
      <button class="share-btn" data-playnext-id="${t.id}" title="Putar berikutnya (selipkan setelah lagu ini)">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h10M4 12h6M4 18h10M18 15l3 3-3 3M21 18h-9" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
      <button class="icon-btn addpl-toggle" data-addpl-id="${t.id}" title="Tambah ke playlist">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14" stroke-linecap="round"/></svg>
      </button>
      <button class="icon-btn like-toggle ${isLiked?'liked':''}" data-id="${t.id}" title="Suka">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="${isLiked?'currentColor':'none'}" stroke="currentColor" stroke-width="2"><path d="M20.8 4.6a5.5 5.5 0 00-7.8 0L12 5.6l-1-1a5.5 5.5 0 00-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 000-7.8z"/></svg>
      </button>
    </div>
  </div>`;
}
/* ================================================================
   PERBAIKAN PERFORMA (PRIORITAS 5 — audit event listener & rendering)

   SEBELUM: `attachTrackHandlers()` memasang addEventListener BARU untuk
   SETIAP track (sampai 6 listener/track: play, like, artist-link,
   download, share, play-next, add-to-playlist) SETIAP KALI render()
   dipanggil — dan render() dipanggil di banyak state change kecil
   (like 1 lagu, dsb). Untuk daftar 50+ lagu (wajar setelah beberapa kali
   "Muat lebih banyak"), itu artinya RATUSAN addEventListener baru
   dibuat berulang-ulang untuk perubahan yang sebenarnya cuma butuh
   toggle 1 class CSS. Ini pemborosan CPU/memori nyata di rendering,
   walau BUKAN memory leak sungguhan (listener lama otomatis di-GC
   karena elemen lamanya dibuang lewat innerHTML replace) — tetap
   O(n) kerja yang tidak perlu di tiap render.

   SEKARANG: 1 listener delegasi terpasang SEKALI di #content (lihat
   dekat akhir file, initTrackListDelegation()), memakai event bubbling
   + `event.target.closest()` untuk tahu elemen mana yang diklik —
   O(1) terlepas dari berapa banyak track yang sedang ditampilkan.
   `activeTrackList` menyimpan referensi array track yang SEDANG
   ditampilkan (diperbarui oleh tiap fungsi render tampilan), dipakai
   listener delegasi untuk mencari objek track dari `id` yang diklik.
   ================================================================ */
let activeTrackList = [];
function attachTrackHandlers(container, list){
  // Nama fungsi & signature SENGAJA dipertahankan sama (container, list) supaya
  // 11 titik pemanggilan yang sudah ada di file ini TIDAK PERLU diubah satu-satu —
  // cuma isinya yang berubah total, dari "pasang N listener" jadi "simpan referensi list".
  activeTrackList = list;
}
function initTrackListDelegation(){
  const content = document.getElementById('content'); // elemen ini PERSISTEN lintas render — cuma innerHTML-nya yang diganti tiap render, elemen #content sendiri tidak pernah dibuat ulang, jadi aman dipasangi listener SEKALI di sini
  content.addEventListener('click', (e) => {
    // Urutan pengecekan dari PALING SPESIFIK ke PALING UMUM — meniru urutan
    // early-return di versi lama (like-toggle/addpl-toggle di-skip dulu dari
    // listener "klik untuk putar" yang lebih umum, karena keduanya nested di
    // dalam elemen [data-id] yang sama).
    const likeBtn = e.target.closest('.like-toggle');
    if(likeBtn){
      e.stopPropagation();
      const t = activeTrackList.find(x => x.id === likeBtn.dataset.id); if(!t) return;
      const idx = state.liked.findIndex(x => x.id === t.id);
      if(idx === -1) state.liked.push(t); else state.liked.splice(idx,1);
      persist(); render();
      return;
    }
    const artistLink = e.target.closest('.artist-link');
    if(artistLink){ e.stopPropagation(); goToArtist(artistLink.dataset.artist); return; }

    const dlBtn = e.target.closest('[data-dl-id]');
    if(dlBtn){
      e.stopPropagation();
      const t = activeTrackList.find(x => x.id === dlBtn.dataset.dlId); if(!t) return;
      toggleDownload(t, dlBtn);
      return;
    }
    const shareBtn = e.target.closest('[data-share-id]');
    if(shareBtn){
      e.stopPropagation();
      const t = activeTrackList.find(x => x.id === shareBtn.dataset.shareId); if(!t) return;
      shareTrack(t);
      return;
    }
    const playNextBtn = e.target.closest('[data-playnext-id]');
    if(playNextBtn){
      e.stopPropagation();
      const t = activeTrackList.find(x => x.id === playNextBtn.dataset.playnextId); if(!t) return;
      playNextInQueue(t);
      return;
    }
    const addplBtn = e.target.closest('[data-addpl-id]');
    if(addplBtn){
      e.stopPropagation();
      const t = activeTrackList.find(x => x.id === addplBtn.dataset.addplId); if(!t) return;
      openPlaylistPopover(t);
      return;
    }
    // Paling umum: klik di mana pun pada baris/kartu track (tapi bukan salah satu
    // tombol aksi di atas, sudah ditangani & return duluan) => putar track itu.
    const trackEl = e.target.closest('[data-id]');
    if(trackEl){
      const t = activeTrackList.find(x => x.id === trackEl.dataset.id);
      if(t) playTrack(t, activeTrackList);
    }
  });
}

/* ================= ADD TO PLAYLIST ================= */
let plPopoverTrack = null;
function openPlaylistPopover(track){
  plPopoverTrack = track;
  document.getElementById('plPopSub').textContent = track.title + ' — ' + track.channel;
  renderPlaylistPopoverList();
  document.getElementById('pl-popover-overlay').style.display = 'flex';
}
function closePlaylistPopover(){
  document.getElementById('pl-popover-overlay').style.display = 'none';
  plPopoverTrack = null;
}
function renderPlaylistPopoverList(){
  const list = document.getElementById('plPopList');
  if(state.playlists.length === 0){
    list.innerHTML = `<div style="padding:16px 4px; font-size:12.5px; color:var(--ivory-dim);">Belum ada playlist. Buat satu di bawah.</div>`;
    return;
  }
  list.innerHTML = state.playlists.map(p => {
    const has = p.tracks.some(t => t.id === plPopoverTrack.id);
    return `
    <div class="pl-pop-item ${has?'checked':''}" data-pl-toggle="${p.id}">
      <div class="pl-check">${has ? '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#14170D" stroke-width="3"><path d="M20 6L9 17l-5-5"/></svg>' : ''}</div>
      <div class="pl-name">${escapeHtml(p.name)}</div>
      <div class="pl-count">${p.tracks.length}</div>
    </div>`;
  }).join('');
  list.querySelectorAll('[data-pl-toggle]').forEach(item => {
    item.onclick = () => {
      const p = state.playlists.find(x => x.id === item.dataset.plToggle);
      const idx = p.tracks.findIndex(t => t.id === plPopoverTrack.id);
      if(idx === -1){ p.tracks.push(plPopoverTrack); showToast(`Ditambahkan ke "${p.name}"`); }
      else { p.tracks.splice(idx,1); showToast(`Dihapus dari "${p.name}"`); }
      persist();
      renderPlaylistPopoverList();
      renderPlaylistSidebar();
      if(state.view.startsWith('playlist:')) render();
    };
  });
}
document.getElementById('plPopNewBtn').onclick = () => {
  const name = prompt('Nama playlist baru:');
  if(name && name.trim()){
    const p = { id: 'p'+Date.now(), name: name.trim(), tracks: plPopoverTrack ? [plPopoverTrack] : [] };
    state.playlists.push(p);
    persist(); renderPlaylistSidebar(); renderPlaylistPopoverList();
    if(plPopoverTrack) showToast(`Playlist "${p.name}" dibuat & lagu ditambahkan`);
  }
};
document.getElementById('plPopDoneBtn').onclick = closePlaylistPopover;
document.getElementById('pl-popover-overlay').addEventListener('click', (e) => {
  if(e.target.id === 'pl-popover-overlay') closePlaylistPopover();
});

let toastTimer = null;
function showToast(msg){
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

function renderApiErrorHtml(err){
  const msg = (err.message || '').toLowerCase();
  const isYoutube = err.source === 'youtube';
  let title = isYoutube ? 'Gagal terhubung ke YouTube' : 'Gagal terhubung ke Jamendo';
  let solution = 'Coba cari ulang beberapa saat lagi.';

  // PERBAIKAN BUG: pesan error di bawah ini SEBELUM migrasi backend ditulis
  // untuk skenario BYOK, saat API key adalah milik USER sendiri (disalin dari
  // Google Cloud Console mereka pribadi) — jadi instruksi "buka Google Cloud
  // Console, salin ulang key" itu masuk akal untuk mereka perbaiki sendiri.
  // SEKARANG key adalah milik SERVER (environment variable, dikonfigurasi
  // developer), bukan milik user biasa — user yang melihat pesan "buka Google
  // Cloud Console" akan BINGUNG karena mereka tidak pernah punya akses ke situ
  // sama sekali. Pesan di bawah ditulis ulang total supaya sesuai audiens yang
  // BENAR (pengunjung biasa aplikasi, bukan developer) — detail teknis
  // lengkap (kode alasan asli dari YouTube/Jamendo) tetap tercatat di log
  // backend (lihat netlify/functions/lib/logger.js) untuk developer, cukup
  // TIDAK ditampilkan ke pengunjung yang tidak bisa berbuat apa-apa dengan
  // informasi itu.
  if(err.quotaExhausted){
    title = 'Kuota YouTube sedang habis untuk hari ini';
    solution = 'Semua pengguna berbagi kuota harian YouTube yang sama — sedang habis untuk sekarang. Coba pakai sumber Indie (Jamendo) yang kuotanya jauh lebih longgar, atau coba lagi besok.';
  } else if(err.message === 'network'){
    title = 'Tidak ada koneksi ke server';
    solution = `Permintaan gagal terkirim sama sekali${err.detail ? ' (' + escapeHtml(err.detail) + ')' : ''}. Cek koneksi internet kamu, matikan ad-blocker/VPN sebentar, atau coba jaringan lain.`;
  } else if(err.httpStatus === 503 || msg.includes('belum dikonfigurasi')){
    title = isYoutube ? 'Sumber YouTube sedang tidak tersedia' : 'Sumber Indie sedang tidak tersedia';
    solution = `Coba pakai sumber ${isYoutube ? 'Indie (Jamendo)' : 'Mainstream (YouTube)'} untuk sementara.`;
  } else if(err.httpStatus === 429){
    title = 'Terlalu banyak permintaan';
    solution = 'Tunggu sebentar, lalu coba lagi.';
  } else if(msg){
    title = isYoutube ? 'YouTube menolak permintaan' : 'Jamendo menolak permintaan';
    solution = 'Coba cari ulang beberapa saat lagi, atau pakai sumber lain untuk sementara.';
  }
  return `
    <div class="empty-state" style="max-width:520px; margin:0 auto;">
      <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="var(--danger)" stroke-width="1.5"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg>
      <h3 style="color:var(--danger)">${title}</h3>
      <p style="text-align:left; margin-top:10px;">${solution}</p>
      <button class="btn-primary" style="margin-top:18px;" data-action="retry-render">Coba lagi</button>
    </div>`;
}

async function renderHome(){
  const content = document.getElementById('content');
  content.innerHTML = `
    <div class="hero">
      <div class="hero-eyebrow"><span class="dot"></span>SoundWave · Streaming musik gratis</div>
      <h1>Musik tanpa batas, tanpa iklan, tanpa langganan.</h1>
      <p>Jelajahi jutaan lagu dari musisi independen di seluruh dunia. Cari apa saja atau pilih genre favoritmu di sidebar — semuanya gratis penuh.</p>
      <button class="btn-primary" id="heroSearchBtn">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
        Mulai cari lagu
      </button>
    </div>
    <div id="homeSections"></div>
  `;
  document.getElementById('heroSearchBtn').onclick = () => document.getElementById('searchInput').focus();

  // PERBAIKAN BUG BESAR (penyebab pasti "katalog hilang" yang dilaporkan user):
  // blok `if(!state.apiKey)` di sini PENINGGALAN era BYOK, SEHARUSNYA sudah
  // dihapus bersamaan saat migrasi backend (state.apiKey dihapus total dari
  // app-core.js). Karena `state.apiKey` SELALU `undefined` sekarang,
  // `!state.apiKey` SELALU `true` — beranda SELALU menampilkan pesan
  // "Masukkan Client ID untuk mulai" dan `return` lebih awal, TIDAK PERNAH
  // sampai ke kode yang merender katalog genre/trending sungguhan di bawah.
  // Backend sekarang yang menyimpan Jamendo Client ID (env var server), jadi
  // frontend tidak perlu (dan tidak bisa lagi) mengecek keberadaan key sama
  // sekali di sini — kalau backend memang belum dikonfigurasi, itu akan
  // terlihat natural lewat pesan error dari /api/browse saat fetchTrending/
  // fetchByGenre gagal, bukan lewat gate di titik ini.

  const sections = document.getElementById('homeSections');
  if(state.activeGenre){
    sections.innerHTML = `<div class="section-title">Populer di genre ${escapeHtml(state.activeGenre)}</div><div class="grid" id="genreGrid">${skeletonCardsHtml(12)}</div>`;
    const res = await fetchByGenre(state.activeGenre, 18);
    const el = document.getElementById('genreGrid');
    if(res.error){ el.innerHTML = renderApiErrorHtml(res); return; }
    if(!res.results.length){ el.innerHTML = `<div class="loading-row">Tidak ada hasil untuk genre ini.</div>`; return; }
    el.innerHTML = res.results.map(trackCardHtml).join('');
    attachTrackHandlers(el, res.results);
    return;
  }

  sections.innerHTML = `
    <div class="section-title">Sedang Trending <span class="section-sub">Paling populer bulan ini</span></div>
    <div class="grid" id="trendGrid">${skeletonCardsHtml(12)}</div>
    <div id="genreSections"></div>
  `;
  const trendRes = await fetchTrending(12);
  const trendEl = document.getElementById('trendGrid');
  if(trendRes.error){ trendEl.innerHTML = renderApiErrorHtml(trendRes); return; }
  trendEl.innerHTML = trendRes.results.map(trackCardHtml).join('');
  attachTrackHandlers(trendEl, trendRes.results);

  const featured = ['electronic','acoustic','jazz'];
  const genreSections = document.getElementById('genreSections');
  genreSections.innerHTML = featured.map(g => `
    <div class="section-title">Pilihan ${escapeHtml(g)}</div>
    <div class="grid" id="feat-${g}">${skeletonCardsHtml(6)}</div>
  `).join('');
  for(const g of featured){
    const res = await fetchByGenre(g, 6);
    const el = document.getElementById('feat-' + g);
    if(res.error){ el.innerHTML = renderApiErrorHtml(res); break; }
    if(!res.results.length){ el.innerHTML = `<div class="loading-row">Tidak ada hasil.</div>`; continue; }
    el.innerHTML = res.results.map(trackCardHtml).join('');
    attachTrackHandlers(el, res.results);
  }
}

function renderSearch(){
  const content = document.getElementById('content');
  // PERBAIKAN: blok 'nokey' yang dulu ada di sini SUDAH DIHAPUS — itu kode
  // MATI sejak migrasi backend (app-api.js tidak pernah lagi menghasilkan
  // state 'nokey:...', karena key sekarang selalu ada di server, bukan
  // tergantung input user). Blok lama itu juga menyuruh user "masukkan API
  // key di sidebar kiri bawah" — sidebar itu sendiri sudah dihapus total
  // dari index.html saat migrasi, jadi instruksinya sudah tidak masuk akal
  // lagi bahkan sebelum ditemukan sebagai dead code.
  if(state.searching){ content.innerHTML = `<div class="loading-row"><div class="spinner"></div>Mencari...</div>`; return; }
  if(state.searchResults && state.searchResults.errorState){ content.innerHTML = renderApiErrorHtml(state.searchResults); return; }
  if(!state.searchResults || state.searchResults.length === 0){
    content.innerHTML = `
      <div class="empty-state">
        <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="var(--ivory-dim)" stroke-width="1.5"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
        <h3>Cari sesuatu untuk didengarkan</h3>
        <p>Ketik judul lagu, nama artis, atau suasana hati kamu di kotak pencarian atas.</p>
      </div>`;
    return;
  }
  content.innerHTML = `<div class="section-title">Hasil pencarian</div><div class="grid" id="searchGrid"></div><div id="loadMoreWrap" style="text-align:center; margin-top:24px;"></div>`;
  const grid = document.getElementById('searchGrid');
  grid.innerHTML = state.searchResults.map(trackCardHtml).join('');
  attachTrackHandlers(grid, state.searchResults);

  const loadMoreWrap = document.getElementById('loadMoreWrap');
  if(state.searchHasMore){
    loadMoreWrap.innerHTML = `
      <button class="btn-primary" id="loadMoreBtn" style="background:var(--surface); color:var(--ivory); border:1px solid var(--line); box-shadow:none;">Muat Lebih Banyak</button>
      ${state.searchLoadMoreError ? `<div style="color:var(--danger); font-size:12px; margin-top:10px;">Gagal memuat halaman berikutnya, coba lagi.</div>` : ''}
    `;
    document.getElementById('loadMoreBtn').onclick = async function(){
      this.textContent = 'Memuat...'; this.disabled = true;
      await runSearch(state.searchQuery, true);
    };
  }
}

function renderLiked(){
  const content = document.getElementById('content');
  content.innerHTML = `<div class="section-title">Lagu yang Kamu Sukai <span class="section-sub">${state.liked.length} lagu</span>
    ${state.liked.length ? `<button class="btn-primary" id="clearLikedBtn" style="font-size:12px; padding:9px 16px; margin-left:auto; background:transparent; color:var(--danger); border:1px solid var(--danger); box-shadow:none;">Bersihkan Semua</button>` : ''}
  </div><div class="row-list" id="likedList"></div>`;
  const list = document.getElementById('likedList');
  if(state.liked.length === 0){ list.innerHTML = emptyStateHTML('heart', 'Belum ada lagu disukai', 'Tekan ikon hati pada lagu untuk menyimpannya di sini.'); return; }
  list.innerHTML = state.liked.map((t,i) => rowItemHtml(t,i)).join('');
  attachTrackHandlers(list, state.liked);
  const clearBtn = document.getElementById('clearLikedBtn');
  if(clearBtn) clearBtn.onclick = () => {
    const confirmed = confirm(`Hapus semua ${state.liked.length} lagu dari daftar favorit?\n\nIni tidak bisa dibatalkan (kecuali kamu punya file backup).`);
    if(!confirmed) return;
    state.liked = [];
    persist();
    render();
    showToast('Semua lagu favorit dibersihkan');
  };
}
function renderQueue(){
  const content = document.getElementById('content');
  content.innerHTML = `<div class="section-title">Antrean Putar <span class="section-sub">${state.queue.length} lagu · seret untuk atur ulang</span></div><div class="row-list" id="queueList"></div>`;
  const list = document.getElementById('queueList');
  if(state.queue.length === 0){ list.innerHTML = emptyStateHTML('queue', 'Antrean kosong', 'Putar sebuah lagu untuk mulai mengisi antrean.'); return; }
  list.innerHTML = state.queue.map((t,i) => rowItemHtml(t,i,true)).join('');
  attachTrackHandlers(list, state.queue);
  enableQueueDragReorder();
}
function renderPlaylist(pid){
  const p = state.playlists.find(x => x.id === pid);
  const content = document.getElementById('content');
  if(!p){ content.innerHTML = ''; return; }
  content.innerHTML = `<div class="section-title">${escapeHtml(p.name)} <span class="section-sub">${p.tracks.length} lagu</span>
    ${p.tracks.length ? `<button class="btn-primary" id="plToQueueBtn" style="font-size:12px; padding:9px 16px; margin-left:auto;">Tambah Semua ke Antrean</button>` : ''}
  </div><div class="row-list" id="plList"></div>`;
  const list = document.getElementById('plList');
  if(p.tracks.length === 0){ list.innerHTML = emptyStateHTML('playlist', 'Playlist ini masih kosong', 'Tambahkan lagu dari hasil pencarian.'); return; }
  list.innerHTML = p.tracks.map((t,i) => rowItemHtml(t,i)).join('');
  attachTrackHandlers(list, p.tracks);
  const btn = document.getElementById('plToQueueBtn');
  if(btn) btn.onclick = () => addPlaylistToQueue(p.id);
}
function render(){
  const contentEl = document.getElementById('content');
  contentEl.classList.remove('content'); void contentEl.offsetWidth; contentEl.classList.add('content');
  if(state.view === 'home') renderHome();
  else if(state.view === 'search') renderSearch();
  else if(state.view === 'liked') renderLiked();
  else if(state.view === 'queue') renderQueue();
  else if(state.view === 'history') renderHistory();
  else if(state.view === 'downloads') renderDownloads();
  else if(state.view === 'settings') renderSettings();
  else if(state.view.startsWith('playlist:')) renderPlaylist(state.view.split(':')[1]);
  else if(state.view.startsWith('artist:')) renderArtistPage(decodeURIComponent(state.view.split(':')[1]));
}

/* ================= TEMA TERANG/GELAP ================= */
function applyTheme(theme){
  state.theme = theme;
  document.body.classList.toggle('theme-light', theme === 'light');
  localStorage.setItem('soundwave_theme', theme);
}

/* ================= LANJUTKAN POSISI TERAKHIR ================= */
function restoreResumeState(){
  const raw = localStorage.getItem('soundwave_resume');
  if(!raw) return;
  try{
    const data = JSON.parse(raw);
    if(!data.track) return;
    state.queue = data.queue && data.queue.length ? data.queue : [data.track];
    state.queueIndex = data.queueIndex ?? 0;
    document.getElementById('npImg').src = (data.track.thumb && data.track.thumb !== 'null') ? data.track.thumb : '/icon-192.png';
    document.getElementById('npTitle').textContent = data.track.title;
    document.getElementById('npSub').textContent = data.track.channel + ' · lanjutkan dari ' + fmtTime(data.time);
    document.getElementById('curTime').textContent = fmtTime(data.time);
    const onFirstPlay = () => {
      playTrack(data.track, state.queue);
      setTimeout(() => playerSeek(data.time), data.track.source === 'youtube' ? 900 : 300);
      document.getElementById('playBtn').removeEventListener('click', onFirstPlay);
    };
    document.getElementById('playBtn').addEventListener('click', onFirstPlay, { once:true });
  }catch(e){}
}

/* ================= RIWAYAT ================= */
function renderHistory(){
  const content = document.getElementById('content');
  content.innerHTML = `<div class="section-title">Baru Diputar <span class="section-sub">${state.history.length} lagu terakhir</span>
    ${state.history.length ? `<button class="btn-primary" id="clearHistoryBtn" style="font-size:12px; padding:9px 16px; margin-left:auto; background:transparent; color:var(--danger); border:1px solid var(--danger); box-shadow:none;">Bersihkan Riwayat</button>` : ''}
  </div><div class="row-list" id="histList"></div>`;
  const list = document.getElementById('histList');
  if(state.history.length === 0){ list.innerHTML = emptyStateHTML('history', 'Belum ada riwayat', 'Lagu yang kamu putar akan muncul di sini.'); return; }
  list.innerHTML = state.history.map((t,i) => rowItemHtml(t,i)).join('');
  attachTrackHandlers(list, state.history);
  const clearBtn = document.getElementById('clearHistoryBtn');
  if(clearBtn) clearBtn.onclick = () => {
    const confirmed = confirm(`Hapus semua riwayat putar (${state.history.length} lagu)?\n\nIni tidak bisa dibatalkan.`);
    if(!confirmed) return;
    state.history = [];
    localStorage.setItem('soundwave_history', JSON.stringify(state.history));
    render();
    showToast('Riwayat putar dibersihkan');
  };
}

/* ================= HALAMAN ARTIS ================= */
async function renderArtistPage(artistName){
  const content = document.getElementById('content');
  content.innerHTML = `
    <div class="section-title">${escapeHtml(artistName)} <span class="section-sub">Semua lagu dari artis ini</span>
      <button class="btn-primary" id="artistRadioBtn" style="font-size:12px; padding:9px 16px; margin-left:auto;">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 010 8.48M7.76 16.24a6 6 0 010-8.48M19.07 4.93a10 10 0 010 14.14M4.93 19.07a10 10 0 010-14.14"/></svg>
        Putar sebagai Radio
      </button>
    </div>
    <div class="grid" id="artistGrid">${skeletonCardsHtml(12)}</div>`;
  const res = await jamendoRequest({ artist_name: artistName, limit: 24 });
  const el = document.getElementById('artistGrid');
  if(res.error){ el.innerHTML = renderApiErrorHtml(res); return; }
  if(!res.results.length){ el.innerHTML = `<div class="loading-row">Tidak ditemukan lagu lain dari artis ini di katalog Jamendo.</div>`; return; }
  el.innerHTML = res.results.map(trackCardHtml).join('');
  attachTrackHandlers(el, res.results);
  document.getElementById('artistRadioBtn').onclick = () => {
    playTrack(res.results[0], res.results);
    startRadioMode(res.results[0]);
  };
}
function goToArtist(name){
  state.view = 'artist:' + encodeURIComponent(name);
  setActiveNav('');
  render();
}

/* ================= LAGU TERKAIT OTOMATIS MENGISI ANTREAN ================= */
async function fetchRelatedForTrack(track){
  if(track.source === 'youtube') return;
  const res = await jamendoRequest({ artist_name: track.channel, limit: 6 });
  if(res.error || !res.results.length) return;
  const related = res.results.filter(t => t.id !== track.id);
  if(related.length && state.queue[state.queueIndex] && state.queue[state.queueIndex].id === track.id){
    related.slice(0,3).forEach(r => { if(!state.queue.some(q => q.id === r.id)) state.queue.push(r); });
    if(state.view === 'queue') render();
  }
}

/* ================= UNDUH OFFLINE (khusus lagu Jamendo yang diizinkan artisnya) ================= */
async function toggleDownload(track, btnEl){
  const already = state.downloaded.find(d => d.id === track.id);
  if(already){
    const cache = await caches.open('soundwave-downloads');
    await cache.delete(track.downloadUrl || track.audio);
    state.downloaded = state.downloaded.filter(d => d.id !== track.id);
    localStorage.setItem('soundwave_downloaded_meta', JSON.stringify(state.downloaded));
    showToast('Unduhan dihapus');
    render();
    return;
  }
  if(!('caches' in window)){ showToast('Browser ini tidak mendukung penyimpanan offline'); return; }
  if(btnEl) btnEl.innerHTML = '<div class="dl-progress-ring"></div>';
  try{
    const cache = await caches.open('soundwave-downloads');
    const url = track.downloadUrl || track.audio;
    // PERBAIKAN BUG (pola sama dengan bug pemutaran Jamendo yang sudah diperbaiki
    // di index.html): `cache.add(url)` secara default melakukan fetch dalam mode
    // CORS ('cors') dan MEWAJIBKAN respons `ok` — kalau CDN Jamendo tidak mengirim
    // header Access-Control-Allow-Origin (sama seperti kasus <audio crossorigin>
    // sebelumnya), fetch ini GAGAL TOTAL dengan TypeError, unduhan diam-diam tidak
    // pernah tersimpan meski toast "siap didengarkan offline" bisa saja masih
    // tampil kalau errornya tidak tertangkap dengan benar. Sekarang fetch manual
    // dengan `mode: 'no-cors'` — menghasilkan "opaque response" (isinya tidak bisa
    // dibaca JS, tapi TETAP tersimpan penuh & bisa diputar normal saat nanti
    // diambil lagi dari cache, karena pemutaran cuma butuh <audio src>, bukan
    // butuh membaca isi respons dari JavaScript).
    const res = await fetch(url, { mode: 'no-cors' });
    await cache.put(url, res);
    state.downloaded.push(track);
    localStorage.setItem('soundwave_downloaded_meta', JSON.stringify(state.downloaded));
    showToast(`"${track.title}" siap didengarkan offline`);
  }catch(e){
    showToast('Gagal mengunduh, coba lagi');
  }
  render();
}
function renderDownloads(){
  const content = document.getElementById('content');
  content.innerHTML = `<div class="section-title">Musik Offline <span class="section-sub">${state.downloaded.length} lagu tersimpan di perangkat</span></div><div class="row-list" id="dlList"></div>`;
  const list = document.getElementById('dlList');
  if(state.downloaded.length === 0){
    list.innerHTML = emptyStateHTML('download', 'Belum ada lagu offline', 'Cari tombol unduh (ikon panah bawah) pada lagu Jamendo yang mengizinkan unduhan dari artisnya.');
    return;
  }
  list.innerHTML = state.downloaded.map((t,i) => rowItemHtml(t,i)).join('');
  attachTrackHandlers(list, state.downloaded);
}

/* ================= EQUALIZER (bass/treble via Web Audio API) ================= */
let bassFilter, trebleFilter, normalizationGain;
function ensureEqNodes(){
  if(!audioCtx || !analyser) return false;
  if(!bassFilter){
    bassFilter = audioCtx.createBiquadFilter(); bassFilter.type = 'lowshelf'; bassFilter.frequency.value = 200;
    trebleFilter = audioCtx.createBiquadFilter(); trebleFilter.type = 'highshelf'; trebleFilter.frequency.value = 3000;
    normalizationGain = audioCtx.createGain(); normalizationGain.gain.value = 1;
    analyser.disconnect();
    analyser.connect(bassFilter); bassFilter.connect(trebleFilter); trebleFilter.connect(normalizationGain);
    // limiter disambung setelah normalisasi (bukan langsung ke destination) supaya EQ,
    // loudness normalization, & limiter tersambung berurutan tanpa saling rebutan koneksi
    ensureLimiter(normalizationGain);
  }
  bassFilter.gain.value = state.eq.bass;
  trebleFilter.gain.value = state.eq.treble;
  return true;
}

/* ================= SETTINGS PAGE ================= */
function computeListeningStats(){
  const totalPlays = state.history.length;
  const uniqueTracks = new Set(state.history.map(t => t.id)).size;
  const artistCount = {};
  state.history.forEach(t => { artistCount[t.channel] = (artistCount[t.channel]||0) + 1; });
  let topArtist = '';
  let max = 0;
  Object.entries(artistCount).forEach(([name, count]) => { if(count > max){ max = count; topArtist = name; } });
  return { totalPlays, uniqueTracks, topArtist };
}

/* ---- Cek status layanan (Jamendo & LRCLIB) — dipicu manual oleh user, BUKAN
   otomatis saat app dibuka, supaya tidak membebani/memboroskan kuota tanpa
   perlu. YouTube sengaja dikecualikan karena search.list berbayar kuota
   (100 unit/panggilan) — kalau YouTube down, itu sudah ketahuan sendiri lewat
   pesan error saat user mencari, tidak perlu dicek terpisah di sini. ---- */
async function checkServiceStatus(){
  const results = document.getElementById('statusResults');
  results.innerHTML = `<div class="loading-row"><div class="spinner"></div>Memeriksa layanan...</div>`;

  const checks = [
    {
      name: 'Jamendo (musik indie)',
      run: async () => {
        // PERBAIKAN BUG PENINGGALAN MIGRASI: baris ini dulu fetch LANGSUNG ke
        // api.jamendo.com dari browser dengan `state.apiKey` (era BYOK, field
        // itu sudah dihapus dari state — jadi request ini akan mengirim
        // client_id='test' literal, salah, DAN sejak migrasi juga otomatis
        // diblokir CSP connect-src karena api.jamendo.com tidak ada di
        // allowlist). Sekarang cek lewat /api/health kita sendiri — endpoint
        // itu sudah mengecek `jamendoKeyConfigured` di sisi SERVER, jadi hasil
        // pengecekan ini justru lebih akurat (mengecek key yang BENAR-BENAR
        // dipakai backend, bukan key yang salah dikirim dari browser).
        const res = await fetch('/api/health');
        if(!res.ok) return false;
        const data = await res.json();
        return !!data.checks?.jamendoKeyConfigured;
      }
    },
    {
      name: 'LRCLIB (pencari lirik)',
      run: async () => {
        const res = await fetch('https://lrclib.net/api/search?track_name=test');
        return res.ok;
      }
    }
  ];

  const outputs = await Promise.all(checks.map(async (c) => {
    try{
      const ok = await c.run();
      return { name: c.name, ok };
    }catch(e){
      return { name: c.name, ok: false };
    }
  }));

  results.innerHTML = outputs.map(o => `
    <div style="display:flex; align-items:center; gap:8px; font-size:12.5px;">
      <span style="width:8px; height:8px; border-radius:50%; background:${o.ok ? 'var(--teal)' : 'var(--danger)'}; flex-shrink:0;"></span>
      <span>${escapeHtml(o.name)}</span>
      <span style="color:${o.ok ? 'var(--teal)' : 'var(--danger)'}; font-weight:700; margin-left:auto;">${o.ok ? 'Aktif' : 'Bermasalah'}</span>
    </div>
  `).join('');
}

function bindDiagnosticsHandlers(){
  const checkStatusBtn = document.getElementById('checkStatusBtn');
  if(checkStatusBtn) checkStatusBtn.onclick = checkServiceStatus;
  const showBtn = document.getElementById('showDiagnosticsBtn');
  const copyBtn = document.getElementById('copyDiagnosticsBtn');
  const clearBtn = document.getElementById('clearDiagnosticsBtn');
  const output = document.getElementById('diagnosticsOutput');
  if(!showBtn) return;

  function formatLog(){
    const log = getDiagnosticLog();
    if(log.length === 0) return 'Tidak ada error tercatat. Bagus!';
    return log.map((e, i) =>
      `#${i+1} [${e.time}] view="${e.view}"\n${e.message}\n${e.stack || ''}`.trim()
    ).join('\n\n' + '-'.repeat(40) + '\n\n');
  }

  showBtn.onclick = () => {
    const isHidden = output.style.display === 'none';
    output.style.display = isHidden ? 'block' : 'none';
    if(isHidden) output.textContent = formatLog();
  };
  copyBtn.onclick = () => {
    navigator.clipboard.writeText(formatLog()).then(() => showToast('Log diagnostik disalin ke clipboard'));
  };
  clearBtn.onclick = () => {
    clearDiagnosticLog();
    output.textContent = formatLog();
    showToast('Log diagnostik dibersihkan');
    renderSettings();
  };
}

function renderSettings(){
  const stats = computeListeningStats();
  const content = document.getElementById('content');
  content.innerHTML = `
    <div class="section-title">Pengaturan</div>
    <div class="settings-block">
      <h3>Statistik Dengar</h3>
      <div class="settings-sub">Berdasarkan riwayat pemutaran di perangkat ini.</div>
      <div class="stats-grid">
        <div class="stat-box"><div class="stat-num">${stats.totalPlays}</div><div class="stat-label">Total diputar</div></div>
        <div class="stat-box"><div class="stat-num">${stats.uniqueTracks}</div><div class="stat-label">Lagu berbeda</div></div>
        <div class="stat-box"><div class="stat-num" style="font-size:14px;">${escapeHtml(stats.topArtist || '—')}</div><div class="stat-label">Artis favorit</div></div>
      </div>
    </div>
    <div class="settings-block">
      <h3>Tampilan</h3>
      <div class="settings-sub">Pilih tema yang nyaman di mata kamu.</div>
      <div class="theme-switch-row">
        <div class="theme-opt ${state.theme==='dark'?'active':''}" data-theme="dark">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"/></svg>
          <span>Gelap</span>
        </div>
        <div class="theme-opt ${state.theme==='light'?'active':''}" data-theme="light">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4"/></svg>
          <span>Terang</span>
        </div>
      </div>
    </div>
    <div class="settings-block">
      <h3>Equalizer</h3>
      <div class="settings-sub">Berlaku untuk sumber Indie (Jamendo) saat musik sedang diputar.</div>
      <div class="eq-row">
        <label>Bass</label>
        <input type="range" id="eqBass" min="-15" max="15" step="1" value="${state.eq.bass}">
        <span class="eq-val" id="eqBassVal">${state.eq.bass}dB</span>
      </div>
      <div class="eq-row">
        <label>Treble</label>
        <input type="range" id="eqTreble" min="-15" max="15" step="1" value="${state.eq.treble}">
        <span class="eq-val" id="eqTrebleVal">${state.eq.treble}dB</span>
      </div>
    </div>
    <div class="settings-block">
      <h3>Transisi Antar Lagu</h3>
      <div class="settings-sub">Lama crossfade (saling silang volume) menjelang lagu Indie berakhir. Atur ke 0 untuk mematikan crossfade sama sekali (lagu berganti langsung tanpa transisi).</div>
      <div class="eq-row">
        <label>Crossfade</label>
        <input type="range" id="crossfadeSlider" min="0" max="12" step="1" value="${state.crossfadeSec}">
        <span class="eq-val" id="crossfadeVal">${state.crossfadeSec === 0 ? 'Mati' : state.crossfadeSec + 'dtk'}</span>
      </div>
    </div>
    <div class="settings-block">
      <h3>Loudness Normalization</h3>
      <div class="settings-sub">Menyamakan volume rata-rata antar lagu secara otomatis (lagu lawas rekaman pelan tidak jauh lebih kecil dari lagu baru), khusus sumber Indie (Jamendo). Bukan pengukuran LUFS presisi — cuma penyesuaian real-time berbasis level audio yang sedang diputar.</div>
      <label class="filter-check" style="width:fit-content; padding:9px 16px;">
        <input type="checkbox" id="loudnessNormToggle" ${state.loudnessNormalization ? 'checked' : ''}>
        <span>Aktifkan Loudness Normalization</span>
      </label>
    </div>
    <div class="settings-block">
      <h3>Sumber Data</h3>
      <div class="settings-sub">Musik disediakan lewat katalog Indie (Jamendo, bebas iklan) dan Mainstream (YouTube). Kedua sumber sudah aktif otomatis, tidak perlu pengaturan apa pun dari kamu — cukup pilih sumbernya di halaman Cari.</div>
    </div>
    <div class="settings-block">
      <h3>Backup & Pulihkan Data</h3>
      <div class="settings-sub">Unduh semua playlist, lagu favorit, dan riwayat jadi 1 file. Simpan file ini sebelum ganti perangkat atau hapus cache browser, lalu pulihkan lewat tombol import di perangkat baru.</div>
      <div style="display:flex; gap:10px; flex-wrap:wrap;">
        <button class="btn-primary" id="exportBtn" style="box-shadow:none;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" stroke-linecap="round" stroke-linejoin="round"/></svg>
          Unduh Backup
        </button>
        <label class="btn-primary" style="box-shadow:none; background:var(--surface); color:var(--ivory); border:1px solid var(--line); cursor:pointer;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 9V5a2 2 0 00-2-2H5a2 2 0 00-2 2v4M7 14l5-5 5 5M12 9v12" stroke-linecap="round" stroke-linejoin="round"/></svg>
          Pulihkan dari File
          <input type="file" id="importInput" accept="application/json" style="display:none;">
        </label>
      </div>
      <div id="backupMsg" style="font-size:12px; color:var(--teal); margin-top:10px;"></div>
    </div>
    <div class="settings-block">
      <h3>Akun & Sinkronisasi Cloud</h3>
      ${!isSupabaseConfigured() ? `
        <div class="settings-sub">Fitur akun belum aktif — developer belum mengisi <code>supabase-config.js</code>. Sampai saat itu, data tetap aman tersimpan lokal di perangkat ini; pakai "Backup & Pulihkan Data" di atas untuk pindah perangkat manual.</div>
      ` : !currentUser ? `
        <div class="settings-sub">Masuk atau daftar akun gratis supaya playlist, lagu disukai, dan riwayat otomatis tersinkron di semua perangkat kamu — bukan lagi tersimpan lokal doang.</div>
        <div style="display:flex; gap:8px; margin-bottom:14px;">
          <button id="authTabLogin" class="auth-tab active" style="flex:1; padding:10px; border-radius:10px; border:1px solid var(--line); background:var(--surface-hover); color:var(--ivory); cursor:pointer;">Masuk</button>
          <button id="authTabSignup" class="auth-tab" style="flex:1; padding:10px; border-radius:10px; border:1px solid var(--line); background:transparent; color:var(--ivory-dim); cursor:pointer;">Daftar Akun Baru</button>
        </div>
        <div style="display:flex; flex-direction:column; gap:10px; max-width:360px;">
          <input type="email" id="authEmailInput" placeholder="Alamat email" autocomplete="email"
            style="background:var(--bg); border:1px solid var(--line); border-radius:10px; padding:10px 14px; color:var(--ivory);">
          <input type="password" id="authPasswordInput" placeholder="Kata sandi (minimal 6 karakter)" autocomplete="current-password"
            style="background:var(--bg); border:1px solid var(--line); border-radius:10px; padding:10px 14px; color:var(--ivory);">
          <button class="btn-primary" id="authSubmitBtn" style="box-shadow:none;">Masuk</button>
        </div>
        <div id="authMsg" style="font-size:12px; margin-top:10px;"></div>
      ` : `
        <div class="settings-sub">Masuk sebagai <b style="color:var(--ivory);">${escapeHtml(currentUser.email)}</b>.</div>
        <div style="display:flex; align-items:center; gap:8px; margin-bottom:14px; font-size:12px; color:var(--ivory-dim);">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3" stroke-linecap="round"/></svg>
          Terakhir sinkron: <b style="color:var(--ivory);">${formatRelativeSyncTime(getLastSyncedAt())}</b>
          ${isLocalDataDirty() ? '<span style="color:var(--danger); font-weight:700;">· Ada perubahan belum diunggah</span>' : ''}
        </div>
        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          <button class="btn-primary" id="cloudPushBtn" style="box-shadow:none;">Sinkron Sekarang (unggah)</button>
          <button class="btn-primary" id="cloudPullBtn" style="box-shadow:none; background:var(--surface); color:var(--ivory); border:1px solid var(--line);">Muat dari Cloud (unduh)</button>
          <button class="btn-primary" id="signOutBtn" style="box-shadow:none; background:transparent; color:var(--danger); border:1px solid var(--danger);">Keluar</button>
        </div>
        <div class="settings-sub" style="margin-top:10px;">Sinkron bersifat <b>manual</b> (tekan tombol di atas) dan "yang terakhir unggah menang" — bukan digabung otomatis. Kalau ubah data di 2 perangkat sebelum sinkron, unggah dari satu perangkat dulu baru muat di perangkat lain.</div>
        <div id="authMsg" style="font-size:12px; margin-top:10px;"></div>
      `}
    </div>
    <div class="settings-block">
      <h3>Status Layanan</h3>
      <div class="settings-sub">Cek apakah Jamendo dan LRCLIB (pencari lirik) sedang bisa diakses. YouTube sengaja tidak dicek di sini supaya tidak memboroskan kuota API harian kamu — kalau YouTube bermasalah, itu akan ketahuan langsung lewat pesan error saat mencari.</div>
      <button class="btn-primary" id="checkStatusBtn" style="box-shadow:none; background:var(--surface); color:var(--ivory); border:1px solid var(--line);">Cek Status Sekarang</button>
      <div id="statusResults" style="margin-top:12px; display:flex; flex-direction:column; gap:8px;"></div>
    </div>
    <div class="settings-block">
      <h3>Diagnostik</h3>
      <div class="settings-sub">Kalau aplikasi terasa aneh atau error, buka panel ini dan salin isinya saat melapor bug — jauh lebih membantu daripada sekadar "tidak bisa jalan".</div>
      <div style="display:flex; gap:10px; flex-wrap:wrap; margin-bottom:10px;">
        <button class="btn-primary" id="showDiagnosticsBtn" style="box-shadow:none; background:var(--surface); color:var(--ivory); border:1px solid var(--line);">Lihat Log Error (${getDiagnosticLog().length})</button>
        <button class="btn-primary" id="copyDiagnosticsBtn" style="box-shadow:none; background:var(--surface); color:var(--ivory); border:1px solid var(--line);">Salin Log</button>
        <button class="btn-primary" id="clearDiagnosticsBtn" style="box-shadow:none; background:transparent; color:var(--danger); border:1px solid var(--danger);">Bersihkan</button>
      </div>
      <pre id="diagnosticsOutput" style="display:none; max-height:220px; overflow:auto; background:var(--bg); border:1px solid var(--line); border-radius:10px; padding:12px; font-size:10.5px; font-family:var(--font-mono); white-space:pre-wrap; color:var(--ivory-dim);"></pre>
    </div>
    <div class="settings-block">
      <h3>Tentang</h3>
      <div class="settings-sub">SoundWave — streaming musik gratis dari Jamendo (indie, bebas iklan) & YouTube (mainstream, embed resmi).</div>
    </div>
  `;
  document.getElementById('exportBtn').onclick = exportBackup;
  document.getElementById('importInput').addEventListener('change', handleImportFile);
  bindAuthSettingsHandlers();
  bindDiagnosticsHandlers();
  document.querySelectorAll('.theme-opt').forEach(el => { el.onclick = () => { applyTheme(el.dataset.theme); renderSettings(); }; });
  document.getElementById('eqBass').oninput = function(){
    state.eq.bass = parseInt(this.value); document.getElementById('eqBassVal').textContent = state.eq.bass + 'dB';
    localStorage.setItem('soundwave_eq', JSON.stringify(state.eq)); ensureEqNodes();
  };
  document.getElementById('eqTreble').oninput = function(){
    state.eq.treble = parseInt(this.value); document.getElementById('eqTrebleVal').textContent = state.eq.treble + 'dB';
    localStorage.setItem('soundwave_eq', JSON.stringify(state.eq)); ensureEqNodes();
  };
  document.getElementById('crossfadeSlider').oninput = function(){
    state.crossfadeSec = parseInt(this.value);
    document.getElementById('crossfadeVal').textContent = state.crossfadeSec === 0 ? 'Mati' : state.crossfadeSec + 'dtk';
    localStorage.setItem('soundwave_crossfade_sec', String(state.crossfadeSec));
  };
  document.getElementById('loudnessNormToggle').addEventListener('change', function(){
    state.loudnessNormalization = this.checked;
    localStorage.setItem('soundwave_loudness_norm', String(this.checked));
    // Begitu dimatikan, kembalikan gain ke netral (1.0) secara halus — supaya tidak
    // "macet" di nilai penyesuaian terakhir sebelum fitur ini dimatikan.
    if(!this.checked && normalizationGain && audioCtx){
      normalizationGain.gain.setTargetAtTime(1, audioCtx.currentTime, 0.6);
    }
  });
}

/* ================= SHARE LINK ================= */
function shareTrack(track){
  const url = `${location.origin}${location.pathname}?play=${track.source||'jamendo'}:${encodeURIComponent(track.id)}`;
  if(navigator.share){
    navigator.share({ title: track.title, text: `Dengarkan "${track.title}" oleh ${track.channel} di SoundWave`, url }).catch(()=>{});
  } else {
    navigator.clipboard.writeText(url).then(() => showToast('Link lagu disalin ke clipboard'));
  }
}

/* ================= DRAG REORDER ANTREAN ================= */
function enableQueueDragReorder(){
  const list = document.getElementById('queueList');
  if(!list) return;
  let dragIdx = null;
  list.querySelectorAll('.row-item').forEach((el, idx) => {
    el.draggable = true;
    el.addEventListener('dragstart', () => { dragIdx = idx; el.classList.add('dragging'); });
    el.addEventListener('dragend', () => { el.classList.remove('dragging'); list.querySelectorAll('.drag-over').forEach(x=>x.classList.remove('drag-over')); });
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drag-over'); });
    el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
    el.addEventListener('drop', (e) => {
      e.preventDefault(); el.classList.remove('drag-over');
      const dropIdx = idx;
      if(dragIdx === null || dragIdx === dropIdx) return;
      const currentTrack = state.queue[state.queueIndex];
      const [moved] = state.queue.splice(dragIdx, 1);
      state.queue.splice(dropIdx, 0, moved);
      state.queueIndex = state.queue.findIndex(t => currentTrack && t.id === currentTrack.id);
      renderQueue();
    });
  });
}

/* ================= HANDLE LINK YANG DIBAGIKAN (?play=jamendo:ID) ================= */
async function handleSharedLink(){
  const params = new URLSearchParams(location.search);
  const play = params.get('play');
  if(!play) return;
  const [src, id] = play.split(':');
  // PERBAIKAN BUG PENINGGALAN MIGRASI BACKEND: baris ini dulu mengecek
  // `!state.apiKey` (key Jamendo milik user, era BYOK) — field itu SUDAH
  // DIHAPUS TOTAL dari state saat migrasi ke backend (lihat app-core.js),
  // jadi `state.apiKey` selalu `undefined`, `!undefined` selalu `true`,
  // dan fungsi ini SELALU return lebih awal — link yang dibagikan tidak
  // pernah berhasil dimuat sejak migrasi, diam-diam tanpa pesan error.
  // Sekarang backend yang menyimpan key (lewat /api/jamendo), jadi cukup
  // cek source-nya saja, tidak perlu cek key di client sama sekali.
  if(src !== 'jamendo') return;
  const res = await jamendoRequest({ id: decodeURIComponent(id) });
  if(res.error || !res.results.length) return;
  const track = res.results[0];
  document.getElementById('npImg').src = (track.thumb && track.thumb !== 'null') ? track.thumb : '/icon-192.png';
  document.getElementById('npTitle').textContent = track.title;
  document.getElementById('npSub').textContent = track.channel + ' · lagu dari link yang dibagikan';
  const onFirstPlay = () => { playTrack(track, [track]); document.getElementById('playBtn').removeEventListener('click', onFirstPlay); };
  document.getElementById('playBtn').addEventListener('click', onFirstPlay, { once:true });
  showToast('Lagu dari link siap diputar — tekan tombol Play');
}

/* ================= DETEKSI OFFLINE ================= */
function updateOfflineBanner(){
  document.getElementById('offlineBanner').classList.toggle('show', !navigator.onLine);
}
window.addEventListener('online', () => { updateOfflineBanner(); showToast('Koneksi internet kembali'); });
window.addEventListener('offline', () => { updateOfflineBanner(); showToast('Koneksi internet terputus'); });

/* ================= KEYBOARD SHORTCUT ================= */
document.addEventListener('keydown', (e) => {
  const tag = (e.target.tagName || '').toLowerCase();
  if(tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;
  switch(e.code){
    case 'Space':
      e.preventDefault(); togglePlay(); break;
    case 'ArrowRight':
      if(e.shiftKey){ e.preventDefault(); playNext(); }
      break;
    case 'ArrowLeft':
      if(e.shiftKey){ e.preventDefault(); playPrev(); }
      break;
    case 'ArrowUp':
      e.preventDefault();
      state.volume = Math.min(100, state.volume + 5);
      document.getElementById('volFill').style.width = state.volume + '%';
      document.getElementById('volbar').setAttribute('aria-valuenow', String(state.volume));
      playerSetVolume(state.volume);
      break;
    case 'ArrowDown':
      e.preventDefault();
      state.volume = Math.max(0, state.volume - 5);
      document.getElementById('volFill').style.width = state.volume + '%';
      document.getElementById('volbar').setAttribute('aria-valuenow', String(state.volume));
      playerSetVolume(state.volume);
      break;
    case 'KeyL':
      document.getElementById('likeBtn').click(); break;
    case 'KeyM':
      state.volume = state.volume > 0 ? 0 : 70;
      document.getElementById('volFill').style.width = state.volume + '%';
      playerSetVolume(state.volume);
      break;
  }
});
function showKeyboardHintOnce(){
  if(localStorage.getItem('soundwave_kbhint_seen')) return;
  localStorage.setItem('soundwave_kbhint_seen', '1');
  setTimeout(() => showToast('Tips: Spasi = play/pause, Shift+panah = next/prev, L = suka'), 2500);
}

/* ================= BACKUP / EXPORT / IMPORT ================= */
function exportBackup(){
  const backup = {
    version: 1, exportedAt: new Date().toISOString(),
    playlists: state.playlists, liked: state.liked, history: state.history
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `soundwave-backup-${new Date().toISOString().slice(0,10)}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  document.getElementById('backupMsg').textContent = 'Backup berhasil diunduh.';
}
function applyBackupData(data){
  if(!data || (!data.playlists && !data.liked && !data.history)) throw new Error('Format file tidak dikenali');
  if(data.playlists) state.playlists = data.playlists;
  if(data.liked) state.liked = data.liked;
  if(data.history) state.history = data.history;
  persist();
  localStorage.setItem('soundwave_history', JSON.stringify(state.history));
  renderPlaylistSidebar();
}
function handleImportFile(e){
  const file = e.target.files[0];
  if(!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try{
      const data = JSON.parse(reader.result);
      applyBackupData(data);
      document.getElementById('backupMsg').textContent = `Berhasil dipulihkan: ${state.playlists.length} playlist, ${state.liked.length} favorit, ${state.history.length} riwayat.`;
      showToast('Data berhasil dipulihkan');
    }catch(err){
      document.getElementById('backupMsg').textContent = 'Gagal membaca file — pastikan ini file backup SoundWave yang valid.';
      document.getElementById('backupMsg').style.color = 'var(--danger)';
    }
  };
  reader.readAsText(file);
}

function formatRelativeSyncTime(isoString){
  if(!isoString) return 'Belum pernah disinkron';
  const diffMs = Date.now() - new Date(isoString).getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if(diffMin < 1) return 'Baru saja';
  if(diffMin < 60) return `${diffMin} menit lalu`;
  const diffHour = Math.floor(diffMin / 60);
  if(diffHour < 24) return `${diffHour} jam lalu`;
  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay} hari lalu`;
}

/* ================= AUTENTIKASI & SINKRONISASI CLOUD (Supabase) ================= */
let authMode = 'login'; // 'login' atau 'signup', dikontrol tab di settings

function bindAuthSettingsHandlers(){
  const pushBtn = document.getElementById('cloudPushBtn');
  const pullBtn = document.getElementById('cloudPullBtn');
  const signOutBtn = document.getElementById('signOutBtn');
  const tabLogin = document.getElementById('authTabLogin');
  const tabSignup = document.getElementById('authTabSignup');
  const submitBtn = document.getElementById('authSubmitBtn');

  if(pushBtn) pushBtn.onclick = async () => {
    const msg = document.getElementById('authMsg');
    msg.style.color = 'var(--ivory-dim)'; msg.textContent = 'Mengunggah ke cloud... (otomatis coba lagi kalau koneksi terputus sebentar)';
    const { error } = await pushCloudData();
    if(error){ msg.style.color = 'var(--danger)'; msg.textContent = 'Gagal sinkron: ' + error; }
    else { msg.style.color = 'var(--teal)'; msg.textContent = 'Berhasil disinkron ke cloud.'; showToast('Data tersinkron ke cloud'); renderSettings(); }
  };
  if(pullBtn) pullBtn.onclick = async () => {
    const msg = document.getElementById('authMsg');
    // Skema sync ini "yang terakhir push menang", BUKAN penggabungan otomatis —
    // kalau ada perubahan lokal yang belum di-upload, tanya dulu ke user
    // supaya tidak kehilangan data tanpa sadar saat data cloud menimpanya.
    if(isLocalDataDirty()){
      const confirmed = confirm(
        'Ada perubahan di perangkat ini yang belum diunggah ke cloud.\n\n' +
        'Memuat data dari cloud sekarang akan MENIMPA perubahan lokal tersebut ' +
        '(playlist/favorit yang baru diubah di sini akan hilang, diganti versi cloud).\n\n' +
        'Lanjutkan memuat dari cloud? (Klik Batal untuk unggah dulu perubahan lokal, baru muat ulang)'
      );
      if(!confirmed) return;
    }
    msg.style.color = 'var(--ivory-dim)'; msg.textContent = 'Memuat dari cloud... (otomatis coba lagi kalau koneksi terputus sebentar)';
    const { error } = await pullCloudData();
    if(error){ msg.style.color = 'var(--danger)'; msg.textContent = 'Gagal memuat: ' + error; }
    else { msg.style.color = 'var(--teal)'; msg.textContent = 'Data terbaru dari cloud berhasil dimuat.'; showToast('Data dimuat dari cloud'); renderSettings(); }
  };
  if(signOutBtn) signOutBtn.onclick = async () => { await signOutUser(); renderSettings(); };

  if(tabLogin) tabLogin.onclick = () => { authMode = 'login'; renderSettings(); };
  if(tabSignup) tabSignup.onclick = () => { authMode = 'signup'; renderSettings(); };
  if(tabLogin && authMode === 'login'){ tabLogin.style.background = 'var(--surface-hover)'; tabLogin.style.color = 'var(--ivory)'; tabSignup.style.background = 'transparent'; tabSignup.style.color = 'var(--ivory-dim)'; }
  if(tabSignup && authMode === 'signup'){ tabSignup.style.background = 'var(--surface-hover)'; tabSignup.style.color = 'var(--ivory)'; tabLogin.style.background = 'transparent'; tabLogin.style.color = 'var(--ivory-dim)'; }
  if(submitBtn) submitBtn.textContent = authMode === 'login' ? 'Masuk' : 'Daftar & Masuk';

  if(submitBtn) submitBtn.onclick = async () => {
    const msg = document.getElementById('authMsg');
    const email = document.getElementById('authEmailInput').value.trim();
    const password = document.getElementById('authPasswordInput').value;
    if(!email || !password){ msg.style.color = 'var(--danger)'; msg.textContent = 'Isi email dan kata sandi dulu.'; return; }
    if(password.length < 6){ msg.style.color = 'var(--danger)'; msg.textContent = 'Kata sandi minimal 6 karakter.'; return; }
    msg.style.color = 'var(--ivory-dim)';
    msg.textContent = authMode === 'login' ? 'Masuk...' : 'Mendaftarkan akun...';
    try{
      if(authMode === 'login'){
        await signInEmail(email, password);
      }else{
        const data = await signUpEmail(email, password);
        if(data && data.user && !data.session){
          msg.style.color = 'var(--teal)';
          msg.textContent = 'Akun dibuat! Cek email kamu untuk konfirmasi, lalu masuk lewat tab "Masuk".';
          return;
        }
      }
      renderSettings();
    }catch(err){
      msg.style.color = 'var(--danger)';
      msg.textContent = 'Gagal: ' + (err.message || 'terjadi kesalahan tak terduga.');
    }
  };
}


/* ================================================================
   VALIDASI LIVE API KEY — DIHAPUS SELURUHNYA (PRIORITAS 1 & 4).
   Blok ini dulu memvalidasi Jamendo/YouTube key yang ditempel user
   langsung dari browser (termasuk memanggil YouTube search.list
   sungguhan, 100 unit kuota, cuma untuk validasi). Sejak migrasi
   backend, tidak ada lagi input API key di UI sama sekali — key
   dikonfigurasi sekali oleh developer lewat environment variable
   server (lihat .env.example), tidak pernah oleh end-user.
   ================================================================ */

/* ================= GABUNGKAN PLAYLIST KE ANTREAN ================= */
function addPlaylistToQueue(playlistId){
  const p = state.playlists.find(x => x.id === playlistId);
  if(!p || p.tracks.length === 0){ showToast('Playlist ini kosong'); return; }
  p.tracks.forEach(t => { if(!state.queue.some(q => q.id === t.id)) state.queue.push(t); });
  showToast(`${p.tracks.length} lagu dari "${p.name}" ditambahkan ke antrean`);
  if(state.view === 'queue') render();
}

/* ================= PUTAR BERIKUTNYA (selipkan setelah lagu yang sedang main) ================= */
function playNextInQueue(track){
  // Kalau antrean masih kosong / belum ada lagu diputar sama sekali, "putar berikutnya"
  // tidak ada artinya — langsung putar saja lagunya sebagai lagu pertama.
  if(state.queue.length === 0 || state.queueIndex === -1){
    playTrack(track, [track]);
    return;
  }
  // Kalau lagu ini KEBETULAN sedang diputar sekarang, tidak ada yang perlu diselipkan.
  const currentTrack = state.queue[state.queueIndex];
  if(currentTrack && currentTrack.id === track.id){
    showToast('Lagu ini sedang diputar sekarang');
    return;
  }
  // Kalau lagu ini sudah ada di posisi lain dalam antrean, PINDAHKAN ke posisi
  // setelah lagu aktif (bukan menduplikasi) — supaya antrean tidak berisi 2 salinan.
  const existingIdx = state.queue.findIndex(q => q.id === track.id);
  if(existingIdx !== -1) state.queue.splice(existingIdx, 1);

  // Cari ulang posisi lagu aktif SETELAH kemungkinan splice di atas, karena index-nya
  // bisa bergeser kalau track yang dihapus tadi berada SEBELUM posisi lagu aktif.
  const activeIdx = state.queue.findIndex(q => q.id === currentTrack.id);
  state.queue.splice(activeIdx + 1, 0, track);
  state.queueIndex = activeIdx; // pastikan penanda "sedang diputar" tetap menunjuk lagu yang sama persis

  showToast(`"${track.title}" akan diputar setelah ini`);
  if(state.view === 'queue') render();
}

/* ================= LOUDNESS NORMALIZATION (Automatic Gain Control real-time) =================
   Bukan true LUFS normalization (itu butuh decode SELURUH file dulu sebelum diputar —
   mahal untuk streaming, dan tidak cocok untuk lagu yang baru pertama kali dimuat).
   Sebagai gantinya, dipakai pendekatan adaptif: ukur RMS (rata-rata amplitudo) dari
   audio yang SEDANG diputar tiap beberapa ratus milidetik, lalu sesuaikan gain secara
   halus mengarah ke target loudness. Hasilnya serupa (lagu pelan tidak jauh lebih kecil
   dari lagu kencang), walau bukan pengukuran akademis presisi seperti LUFS asli. */
let timeDomainData = null;
let lastNormalizationUpdate = 0;
const NORMALIZATION_TARGET_RMS = 0.18; // level "nyaman" hasil coba-coba, bukan standar resmi
const NORMALIZATION_MIN_GAIN = 0.6;
const NORMALIZATION_MAX_GAIN = 2.2;
const NORMALIZATION_UPDATE_INTERVAL_MS = 300; // jangan update tiap frame, biar tidak "goyang" kedengarannya

function updateLoudnessNormalization(){
  if(!state.loudnessNormalization || !analyser || !normalizationGain || !audioCtx) return;
  const now = performance.now();
  if(now - lastNormalizationUpdate < NORMALIZATION_UPDATE_INTERVAL_MS) return;
  lastNormalizationUpdate = now;

  if(!timeDomainData || timeDomainData.length !== analyser.fftSize){
    timeDomainData = new Uint8Array(analyser.fftSize);
  }
  analyser.getByteTimeDomainData(timeDomainData);

  let sumSquares = 0;
  for(let i = 0; i < timeDomainData.length; i++){
    const normalized = (timeDomainData[i] - 128) / 128; // byte 0-255 -> -1..1
    sumSquares += normalized * normalized;
  }
  const rms = Math.sqrt(sumSquares / timeDomainData.length);

  // Bagian nyaris hening (intro lagu, jeda antar bait) diabaikan — kalau dipaksa
  // dinormalisasi juga, gain akan melonjak ekstrem cuma karena sesaat sepi, lalu
  // "kaget" begitu bagian keras dimulai lagi. Ambang 0.01 dipilih dari uji coba.
  if(rms < 0.01) return;

  const targetGain = Math.min(NORMALIZATION_MAX_GAIN, Math.max(NORMALIZATION_MIN_GAIN, NORMALIZATION_TARGET_RMS / rms));
  // setTargetAtTime = transisi halus (time constant 0.6dtk), bukan lompatan tiba-tiba
  // yang kedengaran seperti "pop"/glitch di telinga.
  normalizationGain.gain.setTargetAtTime(targetGain, audioCtx.currentTime, 0.6);
}

/* ================= VOLUME LIMITER (Web Audio DynamicsCompressorNode) ================= */
let limiterNode;
function ensureLimiter(sourceNode){
  if(!audioCtx) return;
  if(!limiterNode){
    limiterNode = audioCtx.createDynamicsCompressor();
    limiterNode.threshold.value = -6; limiterNode.knee.value = 12;
    limiterNode.ratio.value = 8; limiterNode.attack.value = 0.003; limiterNode.release.value = 0.25;
    limiterNode.connect(audioCtx.destination);
  }
  try{
    const src = sourceNode || analyser;
    src.disconnect();
    src.connect(limiterNode);
  }catch(e){}
}

/* ================= RADIO MODE (putar terus otomatis, rekomendasi multi-faktor) =================
   Bukan machine learning sungguhan (situs statis, tanpa server model) — tapi scoring berbobot
   yang jauh lebih pintar dari sekadar "artis/genre sama": menggabungkan sinyal dari lagu pemicu
   (seed), riwayat dengar, dan lagu yang disukai, lalu di-rank, bukan sekadar diacak. */
async function startRadioMode(seedTrack){
  state.radioMode = true; state.radioSeed = seedTrack;
  showToast(`Mode Radio aktif — mengikuti gaya "${seedTrack.channel}"`);
  document.getElementById('radioIndicator').classList.add('show');
}
function stopRadioMode(){
  state.radioMode = false; state.radioSeed = null;
  document.getElementById('radioIndicator').classList.remove('show');
  showToast('Mode Radio dimatikan');
}

// Hitung "profil selera" ringkas dari riwayat + lagu disukai: artis & tag apa yang paling
// sering muncul, supaya rekomendasi juga mempertimbangkan pola dengar keseluruhan, bukan cuma
// 1 lagu pemicu.
function buildTasteProfile(){
  const artistFreq = {}, tagFreq = {};
  const sources = [...(state.history || []), ...(state.liked || [])];
  sources.forEach(t => {
    if(t.channel) artistFreq[t.channel] = (artistFreq[t.channel] || 0) + 1;
    (t.tags || []).forEach(tag => { tagFreq[tag] = (tagFreq[tag] || 0) + 1; });
  });
  const topArtists = Object.entries(artistFreq).sort((a,b) => b[1]-a[1]).slice(0,3).map(e => e[0]);
  const topTags = Object.entries(tagFreq).sort((a,b) => b[1]-a[1]).slice(0,3).map(e => e[0]);
  return { artistFreq, tagFreq, topArtists, topTags };
}

// Skor kecocokan 1 kandidat lagu terhadap seed + profil selera. Skor lebih tinggi = lebih relevan.
function scoreCandidate(track, seed, profile){
  let score = 0;
  if(track.channel === seed.channel) score += 5; // artis persis sama dengan lagu pemicu = sinyal terkuat
  const seedTags = new Set(seed.tags || []);
  (track.tags || []).forEach(tag => { if(seedTags.has(tag)) score += 2; }); // tiap tag yang cocok dgn seed
  if(profile.artistFreq[track.channel]) score += Math.min(profile.artistFreq[track.channel], 3) * 1.5; // sering didengar
  (track.tags || []).forEach(tag => { if(profile.tagFreq[tag]) score += Math.min(profile.tagFreq[tag], 3) * 0.8; });
  score += Math.random() * 1.5; // sedikit variasi acak supaya tidak monoton/kaku persis sama tiap kali
  return score;
}

async function radioFetchMore(){
  if(!state.radioMode || !state.radioSeed) return;
  const seed = state.radioSeed;
  const profile = buildTasteProfile();

  // Kumpulkan kandidat dari beberapa sumber sinyal sekaligus: artis seed, tag seed, DAN
  // artis/tag favorit dari profil selera keseluruhan — supaya lebih variatif & personal.
  const requests = [ jamendoRequest({ artist_name: seed.channel, limit: 8, order: 'popularity_total' }) ];
  if(seed.tags && seed.tags.length){
    requests.push(jamendoRequest({ tags: seed.tags[0], limit: 8, order: 'popularity_month' }));
  }
  if(profile.topArtists[0] && profile.topArtists[0] !== seed.channel){
    requests.push(jamendoRequest({ artist_name: profile.topArtists[0], limit: 6, order: 'popularity_total' }));
  }
  if(profile.topTags[0] && profile.topTags[0] !== (seed.tags && seed.tags[0])){
    requests.push(jamendoRequest({ tags: profile.topTags[0], limit: 6, order: 'popularity_month' }));
  }
  const results = await Promise.all(requests);

  const candidates = [];
  results.forEach(r => { if(r && !r.error) candidates.push(...r.results); });

  // Dedupe (bisa saja 1 lagu muncul dari beberapa query sekaligus) dan buang yang sudah di antrean
  const seen = new Set();
  const fresh = candidates.filter(t => {
    if(t.id === seed.id || state.queue.some(q => q.id === t.id) || seen.has(t.id)) return false;
    seen.add(t.id); return true;
  });

  // Ranking berdasar skor multi-faktor (bukan cuma diacak polos seperti sebelumnya)
  fresh.forEach(t => { t._score = scoreCandidate(t, seed, profile); });
  fresh.sort((a,b) => b._score - a._score);

  fresh.slice(0, 6).forEach(t => { delete t._score; state.queue.push(t); });
  if(state.view === 'queue') render();
}

/* ================= DAFTARKAN HOOK UNTUK MODUL LAIN =================
   WAJIB dipanggil sebelum blok inisialisasi di bawah, supaya begitu
   pengguna berinteraksi (klik, dsb) dan memicu app-player/app-api/
   app-auth memanggil uiHooks.xxx(), fungsinya sudah terisi. */
registerUIHooks({
  render, renderQueueView, renderGenrePills, renderPlaylistSidebar,
  renderSettings, ensureEqNodes, fetchRelatedForTrack, radioFetchMore,
  applyBackupData, showToast, setActiveNav, updateLoudnessNormalization
});

renderGenrePills();
renderPlaylistSidebar();
render();
applyTheme(state.theme);
restoreResumeState();
handleSharedLink();
showKeyboardHintOnce();
updateOfflineBanner();
document.getElementById('stopRadioBtn').onclick = stopRadioMode;

// Event delegation global untuk elemen ber-atribut data-action, dipasang sekali
// di root #app supaya berfungsi walau elemennya baru muncul lewat innerHTML
// dinamis (menggantikan onclick="..." inline, yang tidak bisa akses scope
// modul ES setelah migrasi dari script global biasa).
document.getElementById('app').addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if(!el) return;
  if(el.dataset.action === 'retry-render') render();
});
initTrackListDelegation(); // pasang SEKALI listener delegasi untuk semua aksi track (play/like/download/share/dst) — lihat komentar di definisi attachTrackHandlers/initTrackListDelegation di atas

if('serviceWorker' in navigator){
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(()=>{}); });

  // PERBAIKAN BUG UPDATE-PROPAGATION: strategi stale-while-revalidate di sw.js
  // untuk file JS/HTML berarti kunjungan PERTAMA setelah deploy baru akan tetap
  // menampilkan versi LAMA (dari cache), dan versi baru cuma disiapkan diam-diam
  // di background untuk kunjungan BERIKUTNYA — user harus reload manual 2x untuk
  // benar-benar melihat perbaikan terbaru, sangat membingungkan ("kok fix-nya
  // belum kerasa?"). `controllerchange` menandakan service worker BARU baru saja
  // resmi mengambil alih (terjadi setelah skipWaiting()+clients.claim() di sw.js) —
  // begitu itu terjadi, reload SEKALI secara otomatis supaya versi terbaru
  // langsung terasa di kunjungan yang sama, tanpa user perlu tahu soal cache sama sekali.
  let swRefreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if(swRefreshing) return; // jaga-jaga terhadap event ganda, jangan sampai reload berkali-kali
    swRefreshing = true;
    window.location.reload();
  });
}
