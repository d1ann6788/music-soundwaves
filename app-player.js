/* ================= IMPORT ================= */
import { state, persist, fmtTime, escapeHtml, uiHooks } from './app-core.js';

/* ================= STATE KHUSUS PLAYER ================= */
function pushHistory(track){
  state.history = state.history.filter(t => t.id !== track.id);
  state.history.unshift(track);
  if(state.history.length > 50) state.history = state.history.slice(0, 50);
  localStorage.setItem('soundwave_history', JSON.stringify(state.history));
}
function saveResumeState(){
  if(!state.queue[state.queueIndex]) return;
  const t = currentSource() === 'youtube' ? (ytReady && ytPlayer.getCurrentTime ? ytPlayer.getCurrentTime() : 0) : activeAudio.currentTime;
  localStorage.setItem('soundwave_resume', JSON.stringify({
    track: state.queue[state.queueIndex], time: t || 0, queue: state.queue, queueIndex: state.queueIndex
  }));
}
setInterval(saveResumeState, 4000);
window.addEventListener('beforeunload', saveResumeState);

/* ================= SLEEP TIMER ================= */
let sleepTimerInterval = null;
function startSleepTimer(minutes){
  clearInterval(sleepTimerInterval);
  if(!minutes || minutes <= 0){
    state.sleepTimerEndsAt = null;
    updateSleepTimerUi();
    return;
  }
  state.sleepTimerEndsAt = Date.now() + minutes * 60 * 1000;
  sleepTimerInterval = setInterval(() => {
    if(!state.sleepTimerEndsAt){ clearInterval(sleepTimerInterval); return; }
    const remainingMs = state.sleepTimerEndsAt - Date.now();
    if(remainingMs <= 0){
      playerPause();
      state.sleepTimerEndsAt = null;
      clearInterval(sleepTimerInterval);
      updateSleepTimerUi();
      uiHooks.showToast && uiHooks.showToast('Sleep timer aktif — musik dijeda otomatis');
      return;
    }
    updateSleepTimerUi(remainingMs);
  }, 1000);
  updateSleepTimerUi();
}
function updateSleepTimerUi(remainingMs){
  const btn = document.getElementById('sleepTimerBtn');
  const label = document.getElementById('sleepTimerLabel');
  if(!btn || !label) return;
  if(!state.sleepTimerEndsAt){
    btn.classList.remove('active');
    label.textContent = '';
    return;
  }
  btn.classList.add('active');
  const ms = remainingMs ?? Math.max(0, state.sleepTimerEndsAt - Date.now());
  const totalSec = Math.ceil(ms / 1000);
  const mm = Math.floor(totalSec / 60);
  const ss = totalSec % 60;
  label.textContent = `${mm}:${String(ss).padStart(2,'0')}`;
}
document.getElementById('sleepTimerBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  document.getElementById('sleepTimerMenu').classList.toggle('open');
});
document.querySelectorAll('.sleep-timer-menu [data-sleep-min]').forEach(btn => {
  btn.addEventListener('click', () => {
    const minutes = parseInt(btn.dataset.sleepMin, 10);
    startSleepTimer(minutes);
    document.getElementById('sleepTimerMenu').classList.remove('open');
    if(minutes > 0 && uiHooks.showToast) uiHooks.showToast(`Sleep timer diatur: ${minutes} menit`);
  });
});
// Tutup menu kalau klik di luar area sleep timer
document.addEventListener('click', (e) => {
  if(!e.target.closest('.sleep-timer-wrap')) document.getElementById('sleepTimerMenu').classList.remove('open');
});

/* ================= AUDIO PLAYER (dual-source: Jamendo native <audio> + YouTube iframe resmi) ================= */
/* Dua elemen <audio> dipakai bergantian (activeAudio/idleAudio) supaya transisi antar lagu Jamendo
   bisa crossfade mulus tanpa jeda, mirip aplikasi musik native. */
let activeAudio = document.getElementById('audioElA');
let idleAudio = document.getElementById('audioElB');
activeAudio.volume = state.volume / 100;
idleAudio.volume = state.volume / 100; // gain node yang mengatur audible/tidaknya, bukan .volume
let crossfadeTriggeredFor = null;
// Durasi crossfade sekarang bisa diatur user (Pengaturan → Equalizer), disimpan
// di state.crossfadeSec. Default 4 detik kalau belum pernah diubah.
function getCrossfadeSec(){ return state.crossfadeSec; }

function bindAudioEvents(el){
  el.addEventListener('play', () => { if(el === activeAudio && currentSource() === 'jamendo') onPlayerStarted(); });
  el.addEventListener('pause', () => { if(el === activeAudio && currentSource() === 'jamendo') onPlayerPaused(); });
  el.addEventListener('ended', () => { if(el === activeAudio && currentSource() === 'jamendo') handleTrackEnd(); });
  el.addEventListener('timeupdate', () => {
    if(el !== activeAudio || currentSource() !== 'jamendo') return;
    updateSeekUi(el.currentTime, el.duration);
    maybeStartCrossfade(el);
  });
  el.addEventListener('loadedmetadata', () => { if(el === activeAudio && currentSource() === 'jamendo') document.getElementById('durTime').textContent = fmtTime(el.duration); });
}
bindAudioEvents(activeAudio);
bindAudioEvents(idleAudio);

/* ---- YouTube IFrame Player (dimuat lazy, hanya saat dibutuhkan) ---- */
let ytPlayer = null, ytReady = false, ytApiLoading = false;
function loadYouTubeApi(){
  if(ytApiLoading || window.YT) return;
  ytApiLoading = true;
  const tag = document.createElement('script');
  tag.src = 'https://www.youtube.com/iframe_api';
  document.head.appendChild(tag);
}
window.onYouTubeIframeAPIReady = function(){
  const holder = document.createElement('div');
  holder.id = 'yt-player-holder';
  holder.style.cssText = 'position:fixed;width:2px;height:2px;left:-9999px;top:-9999px;opacity:0.01;pointer-events:none;overflow:hidden;';
  document.body.appendChild(holder);
  ytPlayer = new YT.Player('yt-player-holder', {
    height:'2', width:'2',
    playerVars:{ autoplay:0, controls:0, playsinline:1 },
    events:{
      onReady: () => { ytReady = true; ytPlayer.setVolume(state.volume); },
      onStateChange: (e) => {
        if(currentSource() !== 'youtube') return;
        if(e.data === YT.PlayerState.PLAYING){ onPlayerStarted(); }
        else if(e.data === YT.PlayerState.PAUSED){ onPlayerPaused(); }
        else if(e.data === YT.PlayerState.ENDED){ handleTrackEnd(); }
      }
    }
  });
};

function currentSource(){
  const t = state.queue[state.queueIndex];
  return t ? (t.source || 'jamendo') : 'jamendo';
}

function onPlayerStarted(){
  state.isPlaying = true; updatePlayIcon();
  document.getElementById('ambient').classList.add('playing');
  startVisualizer();
}
function onPlayerPaused(){
  state.isPlaying = false; updatePlayIcon();
  document.getElementById('ambient').classList.remove('playing');
}

function updateSeekUi(cur, dur){
  document.getElementById('curTime').textContent = fmtTime(cur);
  document.getElementById('durTime').textContent = fmtTime(dur);
  const pct = dur ? (cur/dur*100) : 0;
  document.getElementById('seekFill').style.width = pct + '%';
  document.getElementById('seekbar').setAttribute('aria-valuenow', String(Math.round(pct)));
  document.getElementById('seekbar').setAttribute('aria-valuetext', `${fmtTime(cur)} dari ${fmtTime(dur)}`);
  updateLyricsHighlight(cur);
}
function handleTrackEnd(){
  if(state.repeat){ playerSeek(0); playerPlay(); return; }
  // kalau crossfade sudah/sedang berjalan, lagu berikutnya sudah otomatis lanjut duluan
  if(crossfadeTriggeredFor === (state.queue[state.queueIndex] && state.queue[state.queueIndex].id)) return;
  playNext();
}

/* ================= CROSSFADE (transisi mulus antar lagu Jamendo, otomatis di akhir lagu) ================= */
function maybeStartCrossfade(el){
  const track = state.queue[state.queueIndex];
  if(!track || track.source === 'youtube') return;
  if(!el.duration || isNaN(el.duration)) return;
  const remaining = el.duration - el.currentTime;
  if(remaining > getCrossfadeSec() || remaining <= 0) return;
  if(crossfadeTriggeredFor === track.id) return; // sudah dipicu untuk lagu ini

  const nextIdx = state.shuffle ? null : state.queueIndex + 1;
  const nextTrack = state.shuffle
    ? (state.queue.length > 1 ? state.queue[Math.floor(Math.random()*state.queue.length)] : null)
    : (nextIdx < state.queue.length ? state.queue[nextIdx] : (state.queue.length > 1 ? state.queue[0] : null));
  if(!nextTrack || nextTrack.id === track.id || nextTrack.source === 'youtube') return;

  crossfadeTriggeredFor = track.id;
  performCrossfade(nextTrack, remaining);
}

function performCrossfade(nextTrack, fadeDuration){
  try{ ensureAudioGraph(); }catch(e){ return; }
  const outgoing = activeAudio, incoming = idleAudio;
  incoming.src = nextTrack.audio;
  incoming.currentTime = 0;
  const gOut = gainNodeFor(outgoing), gIn = gainNodeFor(incoming);
  gIn.gain.setValueAtTime(0, audioCtx.currentTime);
  incoming.play().catch(()=>{});

  const steps = 30, stepMs = Math.max(30, (fadeDuration*1000) / steps);
  let i = 0;
  const fadeTimer = setInterval(() => {
    i++;
    const t = Math.min(1, i/steps);
    gOut.gain.setValueAtTime(1-t, audioCtx.currentTime);
    gIn.gain.setValueAtTime(t, audioCtx.currentTime);
    if(t >= 1){
      clearInterval(fadeTimer);
      outgoing.pause();
      // tukar peran: elemen yang tadinya idle sekarang jadi aktif
      activeAudio = incoming; idleAudio = outgoing;
      const newIdx = state.queue.findIndex(x => x.id === nextTrack.id);
      state.queueIndex = newIdx !== -1 ? newIdx : state.queueIndex + 1;
      crossfadeTriggeredFor = null;
      applyPlaybackSpeed();
      document.getElementById('npImg').src = (nextTrack.thumb && nextTrack.thumb !== 'null') ? nextTrack.thumb : '/icon-192.png';
      document.getElementById('npTitle').textContent = nextTrack.title;
      document.getElementById('npSub').textContent = nextTrack.channel;
      updateLikeIcon(nextTrack);
      uiHooks.renderQueueView();
      updateMediaSession(nextTrack); if(state.radioMode) uiHooks.radioFetchMore();
      lastActiveLyricIdx = -1;
      fetchLyricsForTrack(nextTrack);
      pushHistory(nextTrack);
      uiHooks.fetchRelatedForTrack(nextTrack);
    }
  }, stepMs);
}

/* ---- YouTube progress dipoll manual karena tidak ada event timeupdate ---- */
let ytProgressTimer = null;
let ytDurationRefinedFor = null;
function startYtProgressLoop(){
  clearInterval(ytProgressTimer);
  ytProgressTimer = setInterval(() => {
    if(currentSource() !== 'youtube' || !ytPlayer || !ytPlayer.getCurrentTime) return;
    const dur = ytPlayer.getDuration() || 0;
    updateSeekUi(ytPlayer.getCurrentTime() || 0, dur);
    const track = state.queue[state.queueIndex];
    if(dur > 0 && track && ytDurationRefinedFor !== track.id){
      ytDurationRefinedFor = track.id;
      refineLyricsWithDuration(track, dur);
    }
  }, 250); // 250ms: sinkron lirik terasa lebih presisi dibanding 500ms sebelumnya
}
startYtProgressLoop();

/* ---- Kontrol pemutaran terpadu, otomatis pilih mesin sesuai sumber lagu ---- */
function playerPlay(){
  if(currentSource() === 'youtube'){ if(ytReady) ytPlayer.playVideo(); }
  else { activeAudio.play().catch(()=>{}); }
}
function playerPause(){
  if(currentSource() === 'youtube'){ if(ytReady) ytPlayer.pauseVideo(); }
  else { activeAudio.pause(); }
}
export function playerSeek(time){
  if(currentSource() === 'youtube'){ if(ytReady) ytPlayer.seekTo(time, true); }
  else { activeAudio.currentTime = time; }
}
export function playerSetVolume(vol){
  document.getElementById('audioElA').volume = vol/100;
  document.getElementById('audioElB').volume = vol/100;
  if(ytReady) ytPlayer.setVolume(vol);
}

/* ---- Kecepatan pemutaran ---- */
const speedSteps = [0.5, 0.75, 1, 1.25, 1.5, 2];
let speedIdx = 2;
function applyPlaybackSpeed(){
  const speed = speedSteps[speedIdx];
  activeAudio.playbackRate = speed;
  if(ytReady && ytPlayer.setPlaybackRate) ytPlayer.setPlaybackRate(speed);
  document.getElementById('speedBtn').textContent = speed + 'x';
}
document.getElementById('speedBtn').onclick = () => {
  speedIdx = (speedIdx + 1) % speedSteps.length;
  applyPlaybackSpeed();
};

/* ---- Visualizer & Gain Graph (Web Audio API) — dipasang permanen ke KEDUA elemen audio
   sejak awal (bukan lazy per-elemen), karena browser hanya mengizinkan createMediaElementSource
   dipanggil SEKALI seumur hidup per elemen <audio>. Gain node per elemen inilah yang dipakai
   untuk crossfade (menaik-turunkan volume dua sumber sekaligus secara mulus). ---- */
export let audioCtx, analyser, vizData;
let gainA, gainB;
function ensureAudioGraph(){
  if(audioCtx) return;
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 64;
  vizData = new Uint8Array(analyser.frequencyBinCount);

  const srcA = audioCtx.createMediaElementSource(document.getElementById('audioElA'));
  gainA = audioCtx.createGain(); gainA.gain.value = 1;
  srcA.connect(gainA); gainA.connect(analyser);

  const srcB = audioCtx.createMediaElementSource(document.getElementById('audioElB'));
  gainB = audioCtx.createGain(); gainB.gain.value = 0;
  srcB.connect(gainB); gainB.connect(analyser);

  analyser.connect(audioCtx.destination);
}
function gainNodeFor(el){ return el.id === 'audioElA' ? gainA : gainB; }

let vizRAF = null;
function startVisualizer(){
  const canvas = document.getElementById('visualizer');
  const ctx = canvas.getContext('2d');
  cancelAnimationFrame(vizRAF);
  if(currentSource() === 'youtube'){
    // YouTube tidak bisa dianalisa Web Audio API (beda origin), tampilkan animasi statis lembut
    let t = 0;
    function drawFake(){
      if(!state.isPlaying){ ctx.clearRect(0,0,canvas.width,canvas.height); return; }
      vizRAF = requestAnimationFrame(drawFake);
      t += 0.12;
      ctx.clearRect(0,0,canvas.width,canvas.height);
      const bars = 5, w = canvas.width / bars;
      for(let i=0;i<bars;i++){
        const v = (Math.sin(t + i*1.3) + 1) / 2;
        const h = Math.max(3, v * canvas.height * 0.8);
        ctx.fillStyle = 'rgba(75,199,184,' + (0.35 + v*0.4) + ')';
        ctx.fillRect(i*w + w*0.28, canvas.height - h, w*0.44, h);
      }
    }
    drawFake();
    return;
  }
  try{ ensureAudioGraph(); if(audioCtx.state === 'suspended') audioCtx.resume(); uiHooks.ensureEqNodes(); }catch(e){ return; }
  function draw(){
    if(!state.isPlaying){ ctx.clearRect(0,0,canvas.width,canvas.height); return; }
    vizRAF = requestAnimationFrame(draw);
    analyser.getByteFrequencyData(vizData);
    if(uiHooks.updateLoudnessNormalization) uiHooks.updateLoudnessNormalization();
    ctx.clearRect(0,0,canvas.width,canvas.height);
    const bars = 5, w = canvas.width / bars;
    for(let i=0;i<bars;i++){
      const v = vizData[i*3] / 255;
      const h = Math.max(3, v * canvas.height);
      ctx.fillStyle = 'rgba(214,162,76,' + (0.35 + v*0.4) + ')';
      ctx.fillRect(i*w + w*0.28, canvas.height - h, w*0.44, h);
    }
  }
  draw();
}

/* ================= PLAYBACK CONTROL ================= */
export function playTrack(track, queueList){
  if(queueList){ state.queue = queueList; state.queueIndex = queueList.findIndex(t => t.id === track.id); }
  else {
    const idx = state.queue.findIndex(t => t.id === track.id);
    if(idx === -1){ state.queue.push(track); state.queueIndex = state.queue.length -1; }
    else state.queueIndex = idx;
  }

  // hentikan mesin yang tidak dipakai supaya tidak dobel suara, dan reset sisa crossfade sebelumnya
  activeAudio.pause();
  idleAudio.pause();
  crossfadeTriggeredFor = null;
  if(audioCtx && gainA && gainB){
    const gActive = gainNodeFor(activeAudio);
    gActive.gain.cancelScheduledValues(audioCtx.currentTime);
    gActive.gain.setValueAtTime(1, audioCtx.currentTime);
    const gIdle = gainNodeFor(idleAudio);
    gIdle.gain.cancelScheduledValues(audioCtx.currentTime);
    gIdle.gain.setValueAtTime(0, audioCtx.currentTime);
  }
  if(ytReady) ytPlayer.pauseVideo();

  if(track.source === 'youtube'){
    loadYouTubeApi();
    document.getElementById('durTime').textContent = '0:00';
    document.getElementById('curTime').textContent = '0:00';
    document.getElementById('seekFill').style.width = '0%';
    if(ytReady){ ytPlayer.loadVideoById(track.ytId); ytPlayer.playVideo(); setTimeout(applyPlaybackSpeed, 500); }
    else { setTimeout(() => { if(ytReady){ ytPlayer.loadVideoById(track.ytId); ytPlayer.playVideo(); setTimeout(applyPlaybackSpeed, 500); } }, 800); }
  } else {
    activeAudio.src = track.audio;
    activeAudio.play().catch(()=>{});
    applyPlaybackSpeed();
  }

  document.getElementById('npImg').src = (track.thumb && track.thumb !== 'null') ? track.thumb : '/icon-192.png';
  document.getElementById('npTitle').textContent = track.title;
  document.getElementById('npSub').textContent = track.channel;
  updateLikeIcon(track);
  uiHooks.renderQueueView();
  updateMediaSession(track); if(state.radioMode && track.id !== (state.radioSeed && state.radioSeed.id)) { state.radioSeed = track; uiHooks.radioFetchMore(); }
  lastActiveLyricIdx = -1;
  fetchLyricsForTrack(track);
  pushHistory(track);
  uiHooks.fetchRelatedForTrack(track);
}

/* ================= LIRIK SINKRON (LRCLIB — gratis, publik, tanpa API key) ================= */
const lyricsPanel = document.getElementById('lyrics-panel');
let lyricsFetchToken = 0;

function parseLRC(lrcText){
  const lines = [];
  const re = /\[(\d{2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  lrcText.split('\n').forEach(rawLine => {
    const matches = [...rawLine.matchAll(re)];
    if(matches.length === 0) return;
    const text = rawLine.replace(re, '').trim();
    matches.forEach(m => {
      const min = parseInt(m[1], 10), sec = parseInt(m[2], 10);
      const ms = m[3] ? parseInt(m[3].padEnd(3,'0'), 10) : 0;
      const time = min*60 + sec + ms/1000;
      lines.push({ time, text: text || '♪' });
    });
  });
  lines.sort((a,b) => a.time - b.time);
  return lines;
}

/* ---- Pembersihan teks untuk pencarian lirik: banyak judul/nama kanal di
   YouTube berisi embel-embel ("Official Video", "Lyrics", "ft. X", "(Remastered)"
   dst) yang bikin pencarian ke LRCLIB gagal cocok. Dibersihkan agresif di sini. ---- */
function cleanForLyricsSearch(text){
  return text
    .replace(/\(.*?\)|\[.*?\]/g, '')                                  // buang isi kurung/kurung siku
    .replace(/\b(official|music|video|audio|lyrics?|lyric video|visualizer|mv|hd|4k|remaster(ed)?|explicit|clean|version|full)\b/gi, '')
    .replace(/\b(ft\.?|feat\.?|featuring)\b.*$/i, '')                  // buang "ft. Artis Lain" dst
    .replace(/\s*-\s*Topic$/i, '')                                    // channel "Artis - Topic"
    .replace(/\bVEVO\b/gi, '')
    .replace(/[|•·–—]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/* ---- Ekstrak "Artis - Judul" dari judul video YouTube itu sendiri. Ini PENTING
   khususnya untuk upload resmi dari CHANNEL LABEL (T-Series, SonyMusicIndia,
   Republic Records, dst) — nama channelnya BUKAN nama artis lagu, jadi
   mengandalkan track.channel sebagai artist_name akan selalu gagal total untuk
   kasus ini. Pola judul "Artis - Judul Lagu" sangat umum dipakai untuk upload
   audio resmi, jadi diekstrak duluan sebagai sumber nama artis yang lebih akurat. ---- */
function extractArtistTitleFromRawTitle(rawTitle){
  // Ambil isi kurung/kurung siku dulu (mis. "(Official Audio)") sebelum di-strip,
  // supaya tidak salah pecah kalau ada tanda "-" di dalam kurung.
  const withoutBrackets = rawTitle.replace(/\(.*?\)|\[.*?\]/g, '').trim();
  const m = withoutBrackets.match(/^(.{1,60}?)\s*[-–—]\s*(.{1,120})$/);
  if(!m) return null;
  return { artist: cleanForLyricsSearch(m[1]), title: cleanForLyricsSearch(m[2]) };
}

async function lrclibSearch(params, signal){
  const res = await fetch(`https://lrclib.net/api/search?${new URLSearchParams(params).toString()}`, { signal });
  if(!res.ok){
    // Bedakan error SERVER (LRCLIB sedang bermasalah) dari "memang tidak ketemu" —
    // sebelumnya semua kegagalan disamaratakan jadi notFound, padahal user butuh
    // tahu bedanya (server down = coba lagi nanti, vs memang tidak ada di database).
    const err = new Error(`LRCLIB HTTP ${res.status}`);
    err.isServerError = true;
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

function sleep(ms){ return new Promise(r => setTimeout(r, ms)); }

/* Membatalkan request LRCLIB yang MASIH BERJALAN dari lagu sebelumnya begitu
   lagu berganti — sebelumnya hanya hasilnya yang diabaikan (lewat lyricsFetchToken)
   tapi request-nya sendiri tetap jalan sampai selesai di background, membebani
   server LRCLIB tanpa guna kalau user sering skip lagu dengan cepat. */
let currentLyricsAbortController = null;

async function fetchLyricsForTrack(track, knownDuration){
  if(currentLyricsAbortController) currentLyricsAbortController.abort();
  const controller = new AbortController();
  currentLyricsAbortController = controller;

  const myToken = ++lyricsFetchToken;
  state.lyrics = { lines: [], loading: true, notFound: false, serverError: false, forTrackId: track.id, isPlainOnly: false };
  if(lyricsPanel.classList.contains('open')) renderLyricsPanel();

  const cleanTitle = cleanForLyricsSearch(track.title);
  const cleanArtist = cleanForLyricsSearch(track.channel);
  const duration = knownDuration || track.duration || null;
  const titleParsed = track.source === 'youtube' ? extractArtistTitleFromRawTitle(track.title) : null;

  // Beberapa percobaan berurutan, dari paling presisi ke paling longgar —
  // berhenti begitu ada hasil dengan lirik SINKRON (syncedLyrics), supaya
  // tidak "menyerah" cuma karena percobaan pertama kebetulan tidak match persis.
  // Untuk lagu YouTube, hasil "Artis - Judul" dari judul video dicoba LEBIH DULU
  // daripada nama channel, karena banyak upload resmi ada di channel LABEL
  // (mis. "T-Series", "SonyMusicIndia") yang bukan nama artis sama sekali.
  const attempts = [];
  if(titleParsed && titleParsed.artist && titleParsed.title){
    if(duration){
      attempts.push(() => lrclibSearch({ track_name: titleParsed.title, artist_name: titleParsed.artist, duration: String(Math.round(duration)) }, controller.signal));
    }
    attempts.push(() => lrclibSearch({ track_name: titleParsed.title, artist_name: titleParsed.artist }, controller.signal));
  }
  if(duration){
    attempts.push(() => lrclibSearch({ track_name: cleanTitle, artist_name: cleanArtist, duration: String(Math.round(duration)) }, controller.signal));
  }
  attempts.push(() => lrclibSearch({ track_name: cleanTitle, artist_name: cleanArtist }, controller.signal));
  if(titleParsed && titleParsed.artist && titleParsed.title){
    attempts.push(() => lrclibSearch({ q: `${titleParsed.title} ${titleParsed.artist}` }, controller.signal));
  }
  attempts.push(() => lrclibSearch({ q: `${cleanTitle} ${cleanArtist}` }, controller.signal));
  attempts.push(() => lrclibSearch({ track_name: titleParsed ? titleParsed.title : cleanTitle }, controller.signal));

  try{
    let found = null;
    for(let i = 0; i < attempts.length; i++){
      if(myToken !== lyricsFetchToken) return; // track sudah berganti di tengah proses
      if(i > 0) await sleep(120); // jeda sopan antar percobaan, tidak membanjiri server LRCLIB
      let results;
      try{
        results = await attempts[i]();
      }catch(attemptErr){
        if(attemptErr.name === 'AbortError') return; // dibatalkan karena track berganti, bukan error sungguhan
        // Error server (mis. LRCLIB 5xx) atau jaringan — SEMUA percobaan berikutnya
        // pasti gagal dengan cara yang sama juga, jadi langsung dilempar ke luar loop
        // (ditangkap oleh catch terluar) daripada memaksa 6x percobaan identik yang percuma.
        throw attemptErr;
      }
      if(results.length === 0) continue;
      // dalam satu percobaan, tetap prioritaskan yang punya syncedLyrics
      found = results.find(d => d.syncedLyrics) || results[0];
      if(found && found.syncedLyrics) break; // sudah dapat yang sinkron, tidak perlu percobaan lebih longgar lagi
      // kalau cuma dapat plainLyrics, simpan sebagai kandidat tapi tetap coba percobaan berikutnya
      // siapa tahu ada versi lain yang sinkron
    }

    if(myToken !== lyricsFetchToken) return;

    if(!found){
      state.lyrics = { lines: [], loading: false, notFound: true, serverError: false, forTrackId: track.id, isPlainOnly: false };
    } else if(found.syncedLyrics){
      state.lyrics = { lines: parseLRC(found.syncedLyrics), loading: false, notFound: false, serverError: false, forTrackId: track.id, isPlainOnly: false };
    } else if(found.plainLyrics){
      const plainLines = found.plainLyrics.split('\n').filter(l => l.trim()).map(text => ({ time: null, text }));
      state.lyrics = { lines: plainLines, loading: false, notFound: false, serverError: false, forTrackId: track.id, isPlainOnly: true };
    } else {
      state.lyrics = { lines: [], loading: false, notFound: true, serverError: false, forTrackId: track.id, isPlainOnly: false };
    }
  }catch(err){
    if(myToken !== lyricsFetchToken) return;
    if(err.name === 'AbortError') return; // dibatalkan karena track berganti — jangan tampilkan status apa pun
    state.lyrics = {
      lines: [], loading: false,
      notFound: !err.isServerError,
      serverError: !!err.isServerError,
      forTrackId: track.id, isPlainOnly: false
    };
  }
  if(lyricsPanel.classList.contains('open')) renderLyricsPanel();
}

/* Untuk lagu YouTube: durasi asli video baru diketahui SETELAH player siap
   (search API YouTube tidak menyertakan durasi tanpa panggilan API tambahan
   yang boros kuota). Begitu durasi asli didapat, coba ulang pencarian lirik
   sekali lagi dengan parameter duration supaya pencocokan lebih presisi —
   tapi HANYA kalau percobaan pertama belum dapat lirik sinkron sama sekali,
   supaya tidak buang-buang request kalau sudah pas dari awal. */
function refineLyricsWithDuration(track, actualDuration){
  if(!actualDuration || track.source !== 'youtube') return;
  if(state.lyrics.forTrackId !== track.id) return; // lagu sudah berganti
  if(state.lyrics.lines.length > 0 && !state.lyrics.isPlainOnly) return; // sudah dapat lirik sinkron, tidak perlu diulang
  fetchLyricsForTrack(track, actualDuration);
}

function renderLyricsPanel(){
  const track = state.queue[state.queueIndex];
  const body = document.getElementById('lyrics-panel-body');
  document.getElementById('lyricsTrackTitle').textContent = track ? track.title : 'Lirik Lagu';
  document.getElementById('lyricsTrackSub').textContent = track ? track.channel : '';

  if(!track){
    body.innerHTML = `<div class="lyrics-empty">Putar sebuah lagu untuk melihat liriknya.</div>`;
    return;
  }
  if(state.lyrics.loading){
    body.innerHTML = `<div class="loading-row"><div class="spinner"></div>Mencari lirik...</div>`;
    return;
  }
  if(state.lyrics.serverError){
    body.innerHTML = `<div class="lyrics-empty">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--danger)" stroke-width="1.5" style="margin-bottom:10px;"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg><br>
      Server pencari lirik (LRCLIB) sedang bermasalah. Coba lagi sebentar lagi — ini bukan berarti lagu ini tidak punya lirik.
    </div>`;
    return;
  }
  if(state.lyrics.notFound || state.lyrics.lines.length === 0){
    body.innerHTML = `<div class="lyrics-empty">Lirik untuk lagu ini belum tersedia di database LRCLIB.</div>`;
    return;
  }
  body.innerHTML = state.lyrics.lines.map((l, i) => `<div class="lyric-line" data-idx="${i}" data-time="${l.time ?? ''}">${escapeHtml(l.text)}</div>`).join('');
  body.querySelectorAll('.lyric-line').forEach(el => {
    el.addEventListener('click', () => {
      const t = el.dataset.time;
      if(t !== '') playerSeek(parseFloat(t));
    });
  });
}

let lastActiveLyricIdx = -1;
function updateLyricsHighlight(currentTime){
  if(!lyricsPanel.classList.contains('open')) return;
  if(state.lyrics.isPlainOnly || state.lyrics.lines.length === 0) return;
  let activeIdx = -1;
  for(let i=0;i<state.lyrics.lines.length;i++){
    if(state.lyrics.lines[i].time !== null && state.lyrics.lines[i].time <= currentTime) activeIdx = i;
    else break;
  }
  if(activeIdx === lastActiveLyricIdx) return;
  lastActiveLyricIdx = activeIdx;
  const body = document.getElementById('lyrics-panel-body');
  body.querySelectorAll('.lyric-line.active').forEach(el => el.classList.remove('active'));
  if(activeIdx >= 0){
    const el = body.querySelector(`[data-idx="${activeIdx}"]`);
    if(el){
      el.classList.add('active');
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }
}

document.getElementById('lyricsBtn').onclick = () => {
  lyricsPanel.classList.toggle('open');
  if(lyricsPanel.classList.contains('open')){
    renderLyricsPanel();
    // langsung highlight baris yang aktif saat itu juga, jangan tunggu tick berikutnya
    lastActiveLyricIdx = -1;
    const cur = currentSource() === 'youtube'
      ? (ytReady && ytPlayer.getCurrentTime ? ytPlayer.getCurrentTime() : 0)
      : activeAudio.currentTime;
    updateLyricsHighlight(cur || 0);
  }
};
document.getElementById('lyricsCloseBtn').onclick = () => lyricsPanel.classList.remove('open');

/* Kontrol title bar/taskbar/lock-screen (Media Session API) dimatikan permanen:
   satu-satunya tombol play di seluruh aplikasi ada di player bar bawah. */
function updateMediaSession(track){ /* sengaja kosong: OS media controls nonaktif */ }
function setupMediaSessionHandlers(){
  if(!('mediaSession' in navigator)) return;
  try{
    navigator.mediaSession.setActionHandler('play', null);
    navigator.mediaSession.setActionHandler('pause', null);
    navigator.mediaSession.setActionHandler('previoustrack', null);
    navigator.mediaSession.setActionHandler('nexttrack', null);
    navigator.mediaSession.setActionHandler('seekto', null);
  }catch(e){}
  navigator.mediaSession.metadata = null;
  navigator.mediaSession.playbackState = 'none';
}
setupMediaSessionHandlers();

export function togglePlay(){ if(state.isPlaying) playerPause(); else playerPlay(); }
function updatePlayIcon(){
  document.getElementById('playIcon').innerHTML = state.isPlaying
    ? '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>'
    : '<path d="M8 5v14l11-7z"/>';
}
export function playNext(){
  if(state.queue.length === 0) return;
  let idx = state.shuffle ? Math.floor(Math.random()*state.queue.length) : state.queueIndex + 1;
  if(idx >= state.queue.length) idx = 0;
  state.queueIndex = idx;
  playTrack(state.queue[idx], state.queue);
}
export function playPrev(){
  if(state.queue.length === 0) return;
  let idx = state.queueIndex - 1;
  if(idx < 0) idx = state.queue.length -1;
  state.queueIndex = idx;
  playTrack(state.queue[idx], state.queue);
}

document.getElementById('playBtn').onclick = togglePlay;
document.getElementById('nextBtn').onclick = playNext;
document.getElementById('prevBtn').onclick = playPrev;
document.getElementById('shuffleBtn').onclick = function(){
  state.shuffle = !state.shuffle;
  this.classList.toggle('active-toggle', state.shuffle);
};
document.getElementById('repeatBtn').onclick = function(){
  state.repeat = !state.repeat;
  this.classList.toggle('active-toggle', state.repeat);
};
document.getElementById('seekbar').onclick = function(e){
  const dur = currentSource()==='youtube' ? (ytReady && ytPlayer.getDuration ? ytPlayer.getDuration() : 0) : activeAudio.duration;
  if(!dur) return;
  const rect = this.getBoundingClientRect();
  playerSeek(dur * ((e.clientX - rect.left) / rect.width));
};
document.getElementById('seekbar').addEventListener('keydown', function(e){
  const dur = currentSource()==='youtube' ? (ytReady && ytPlayer.getDuration ? ytPlayer.getDuration() : 0) : activeAudio.duration;
  if(!dur) return;
  const cur = currentSource()==='youtube' ? (ytReady && ytPlayer.getCurrentTime ? ytPlayer.getCurrentTime() : 0) : activeAudio.currentTime;
  const step = dur * 0.05; // 5% per tekan panah, cukup halus untuk navigasi lagu
  if(e.key === 'ArrowRight'){ e.preventDefault(); playerSeek(Math.min(dur, cur + step)); }
  else if(e.key === 'ArrowLeft'){ e.preventDefault(); playerSeek(Math.max(0, cur - step)); }
  else if(e.key === 'Home'){ e.preventDefault(); playerSeek(0); }
  else if(e.key === 'End'){ e.preventDefault(); playerSeek(dur); }
});
document.getElementById('volbar').onclick = function(e){
  const rect = this.getBoundingClientRect();
  const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  state.volume = Math.round(pct*100);
  document.getElementById('volFill').style.width = state.volume + '%';
  document.getElementById('volbar').setAttribute('aria-valuenow', String(state.volume));
  playerSetVolume(state.volume);
};
document.getElementById('volbar').addEventListener('keydown', function(e){
  let delta = 0;
  if(e.key === 'ArrowRight' || e.key === 'ArrowUp') delta = 5;
  else if(e.key === 'ArrowLeft' || e.key === 'ArrowDown') delta = -5;
  else if(e.key === 'Home'){ delta = -state.volume; }
  else if(e.key === 'End'){ delta = 100 - state.volume; }
  else return;
  e.preventDefault();
  e.stopPropagation(); // cegah dobel dengan shortcut global panah atas/bawah di app-ui.js
  state.volume = Math.max(0, Math.min(100, state.volume + delta));
  document.getElementById('volFill').style.width = state.volume + '%';
  document.getElementById('volbar').setAttribute('aria-valuenow', String(state.volume));
  playerSetVolume(state.volume);
});
document.getElementById('likeBtn').onclick = function(){
  const t = state.queue[state.queueIndex];
  if(!t) return;
  const idx = state.liked.findIndex(x => x.id === t.id);
  if(idx === -1) state.liked.push(t); else state.liked.splice(idx,1);
  persist();
  updateLikeIcon(t);
  if(state.view === 'liked') uiHooks.render();
};
function updateLikeIcon(track){
  const btn = document.getElementById('likeBtn');
  const isLiked = state.liked.some(x => x.id === track.id);
  btn.classList.toggle('liked', isLiked);
  btn.querySelector('svg').setAttribute('fill', isLiked ? 'currentColor' : 'none');
}

