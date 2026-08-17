/**
 * Tes otomatis untuk fungsi-fungsi murni (pure functions) di SoundWave.
 * Jalankan dengan: node tests/logic-tests.js
 *
 * Ini BUKAN test framework penuh (Jest dll) — sengaja ditulis manual tanpa
 * dependency supaya bisa jalan langsung dengan Node bawaan, konsisten dengan
 * filosofi proyek ini (zero build step, zero dependency).
 */

let passed = 0, failed = 0;
function assertEqual(actual, expected, label){
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if(a === e){ passed++; console.log(`  ✓ ${label}`); }
  else { failed++; console.log(`  ✕ ${label}\n    dapat:    ${a}\n    diharap: ${e}`); }
}
function assertTrue(cond, label){
  if(cond){ passed++; console.log(`  ✓ ${label}`); }
  else { failed++; console.log(`  ✕ ${label} (kondisi salah)`); }
}

/* ============================================================
   1. parseLRC — parsing format lirik LRC jadi array {time, text}
   ============================================================ */
console.log('\n[1] parseLRC()');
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

assertEqual(
  parseLRC('[00:12.50]Halo dunia\n[00:15.00]Baris kedua'),
  [{ time: 12.5, text: 'Halo dunia' }, { time: 15, text: 'Baris kedua' }],
  'parsing 2 baris dasar dengan milidetik'
);
assertEqual(
  parseLRC('[01:05]Tanpa milidetik'),
  [{ time: 65, text: 'Tanpa milidetik' }],
  'parsing tanpa milidetik (format [mm:ss] saja)'
);
assertEqual(
  parseLRC('[00:20.00][00:40.00]Chorus berulang'),
  [{ time: 20, text: 'Chorus berulang' }, { time: 40, text: 'Chorus berulang' }],
  'satu baris dengan 2 timestamp (lirik berulang) menghasilkan 2 entri'
);
assertEqual(
  parseLRC('teks tanpa timestamp sama sekali'),
  [],
  'baris tanpa timestamp diabaikan'
);
assertEqual(
  parseLRC('[00:30.00]\n[00:10.00]Lebih awal'),
  [{ time: 10, text: 'Lebih awal' }, { time: 30, text: '♪' }],
  'hasil selalu terurut naik berdasar waktu, baris kosong jadi simbol ♪'
);

/* ============================================================
   2. escapeHtml — mencegah XSS dari judul lagu/nama artis
   ============================================================ */
console.log('\n[2] escapeHtml()');
function escapeHtml(s){ return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

assertEqual(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;', 'tag script di-escape');
assertEqual(escapeHtml(`It's "quoted"`), 'It&#39;s &quot;quoted&quot;', 'kutip tunggal & ganda di-escape');
assertEqual(escapeHtml('Judul Normal'), 'Judul Normal', 'teks normal tidak berubah');

/* ============================================================
   3. Mapping data Jamendo API -> objek track internal
   ============================================================ */
console.log('\n[3] Mapping data Jamendo');
function mapJamendoResults(results){
  return (results || []).map(t => ({
    id: String(t.id), title: t.name, channel: t.artist_name,
    thumb: t.image || t.album_image || 'icon-192.png', audio: t.audio, source: 'jamendo',
    downloadUrl: (t.audiodownload_allowed && t.audiodownload) ? t.audiodownload : null,
    tags: (t.musicinfo && t.musicinfo.tags && t.musicinfo.tags.genres) ? t.musicinfo.tags.genres : []
  })).filter(t => t.audio);
}

assertEqual(
  mapJamendoResults([{ id: 123, name: 'Lagu A', artist_name: 'Artis A', image: 'x.jpg', audio: 'a.mp3', audiodownload_allowed: true, audiodownload: 'dl.mp3' }]),
  [{ id: '123', title: 'Lagu A', channel: 'Artis A', thumb: 'x.jpg', audio: 'a.mp3', source: 'jamendo', downloadUrl: 'dl.mp3', tags: [] }],
  'field dasar ter-mapping benar, termasuk downloadUrl saat diizinkan'
);
assertEqual(
  mapJamendoResults([{ id: 1, name: 'X', artist_name: 'Y', audio: 'a.mp3', audiodownload_allowed: false, audiodownload: 'dl.mp3' }])[0].downloadUrl,
  null,
  'downloadUrl null saat audiodownload_allowed = false (menghormati lisensi artis)'
);
assertEqual(
  mapJamendoResults([{ id: 2, name: 'NoAudio', artist_name: 'Z', audio: '' }]).length,
  0,
  'track tanpa field audio disaring (tidak bisa diputar jadi tidak ditampilkan)'
);
assertEqual(
  mapJamendoResults([{ id: 3, name: 'ID as number', artist_name: 'W', audio: 'x.mp3' }])[0].id,
  '3',
  'id selalu dikonversi jadi string (konsisten untuk perbandingan .id === .id)'
);

/* ============================================================
   4. Kalkulasi durasi crossfade (memastikan trigger tepat waktu)
   ============================================================ */
console.log('\n[4] Logika trigger crossfade');
const CROSSFADE_SEC = 4;
function shouldTriggerCrossfade(duration, currentTime){
  if(!duration || isNaN(duration)) return false;
  const remaining = duration - currentTime;
  return remaining <= CROSSFADE_SEC && remaining > 0;
}
assertTrue(shouldTriggerCrossfade(180, 177) === true, 'trigger saat sisa 3 detik (di dalam window 4 detik)');
assertTrue(shouldTriggerCrossfade(180, 170) === false, 'tidak trigger saat sisa masih 10 detik');
assertTrue(shouldTriggerCrossfade(180, 180) === false, 'tidak trigger tepat di detik terakhir (remaining=0, harus playNext biasa)');
assertTrue(shouldTriggerCrossfade(NaN, 5) === false, 'tidak trigger kalau durasi belum termuat (NaN)');

/* ============================================================
   5. cleanForLyricsSearch — pembersihan judul/kanal untuk pencarian LRCLIB
   ============================================================ */
console.log('\n[5] cleanForLyricsSearch()');
function cleanForLyricsSearch(text){
  return text
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .replace(/\b(official|music|video|audio|lyrics?|lyric video|visualizer|mv|hd|4k|remaster(ed)?|explicit|clean|version|full)\b/gi, '')
    .replace(/\b(ft\.?|feat\.?|featuring)\b.*$/i, '')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\bVEVO\b/gi, '')
    .replace(/[|•·–—]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
assertEqual(cleanForLyricsSearch('Blinding Lights (Official Music Video)'), 'Blinding Lights', 'buang embel-embel "(Official Music Video)"');
assertEqual(cleanForLyricsSearch('Shape of You ft. Justin Bieber [Lyrics]'), 'Shape of You', 'buang "ft. Artis Lain" dan "[Lyrics]"');
assertEqual(cleanForLyricsSearch('The Weeknd - Topic'), 'The Weeknd', 'buang suffix channel "- Topic"');
assertEqual(cleanForLyricsSearch('Adele VEVO'), 'Adele', 'buang suffix "VEVO"');
assertEqual(cleanForLyricsSearch('Perfect | Official Lyric Video HD'), 'Perfect', 'buang separator "|" dan embel-embel kualitas video');

/* ============================================================
   6. extractArtistTitleFromRawTitle — parsing "Artis - Judul" dari judul
      video YouTube, penting untuk upload di channel LABEL (bukan nama artis)
   ============================================================ */
console.log('\n[6] extractArtistTitleFromRawTitle()');
function extractArtistTitleFromRawTitle(rawTitle){
  const withoutBrackets = rawTitle.replace(/\(.*?\)|\[.*?\]/g, '').trim();
  const m = withoutBrackets.match(/^(.{1,60}?)\s*[-–—]\s*(.{1,120})$/);
  if(!m) return null;
  return { artist: cleanForLyricsSearch(m[1]), title: cleanForLyricsSearch(m[2]) };
}
assertEqual(
  extractArtistTitleFromRawTitle('The Weeknd - Blinding Lights (Official Music Video)'),
  { artist: 'The Weeknd', title: 'Blinding Lights' },
  'ekstrak artis & judul dari upload channel label (pola "Artis - Judul")'
);
assertEqual(
  extractArtistTitleFromRawTitle('Ed Sheeran - Shape of You [Official Audio]'),
  { artist: 'Ed Sheeran', title: 'Shape of You' },
  'tetap benar walau embel-embel pakai kurung siku'
);
assertEqual(
  extractArtistTitleFromRawTitle('Levitating'),
  null,
  'judul tanpa tanda pisah "-" aman kembalikan null (tidak salah tebak)'
);

/* ============================================================
   7. buildSearchCacheKey() — logika pembentukan kunci cache pencarian
   (perbaikan audit kuota YouTube: cache in-memory/persisten per
   query+filter+page). CATATAN: audioOnlyFilter SENGAJA TIDAK lagi
   jadi bagian key (lihat perbaikan lanjutan #3) — cache menyimpan
   hasil MENTAH, filter diterapkan di lapisan tampilan.
   ============================================================ */
console.log('\n[7] buildSearchCacheKey()');
function normalizeSearchQuery(query){
  return String(query || '').trim().toLowerCase().replace(/\s+/g, ' ');
}
function buildSearchCacheKey(source, query, filters, pageKey){
  return JSON.stringify([source, normalizeSearchQuery(query), filters.duration || '', filters.tags || '', pageKey ?? '__first__']);
}
assertTrue(
  buildSearchCacheKey('youtube', 'coldplay', {duration:'',tags:''}, undefined)
    === buildSearchCacheKey('youtube', 'coldplay', {duration:'',tags:''}, undefined),
  'query+filter+page identik menghasilkan cache key yang sama (cache HIT diharapkan)'
);
assertTrue(
  buildSearchCacheKey('youtube', 'coldplay', {duration:'short',tags:''}, undefined)
    !== buildSearchCacheKey('youtube', 'coldplay', {duration:'',tags:''}, undefined),
  'filter durasi berbeda menghasilkan cache key berbeda (tidak boleh cache HIT palsu)'
);
assertTrue(
  buildSearchCacheKey('youtube', 'coldplay', {duration:'',tags:''}, 'pageTokenABC')
    !== buildSearchCacheKey('youtube', 'coldplay', {duration:'',tags:''}, undefined),
  'halaman berbeda (pageToken) menghasilkan cache key berbeda (paginasi tidak boleh saling menimpa)'
);
assertTrue(
  buildSearchCacheKey('youtube', 'coldplay', {duration:'',tags:''}, undefined)
    !== buildSearchCacheKey('jamendo', 'coldplay', {duration:'',tags:''}, undefined),
  'sumber berbeda (youtube vs jamendo) menghasilkan cache key berbeda'
);
assertEqual(
  buildSearchCacheKey('youtube', 'Coldplay', {duration:'',tags:''}, undefined),
  buildSearchCacheKey('youtube', '  coldplay  ', {duration:'',tags:''}, undefined),
  'query beda kapitalisasi/spasi ("Coldplay" vs "  coldplay  ") menghasilkan cache key SAMA (harus cache HIT, bukan 2x fetch)'
);

/* ============================================================
   8. checkYoutubeQuotaWarningTier() — logika ambang peringatan bertingkat
   (50% / 80% / 95%), disimulasikan dengan localStorage in-memory sederhana
   agar tidak butuh browser sungguhan.
   ============================================================ */
console.log('\n[8] checkYoutubeQuotaWarningTier() — logika ambang bertingkat');
function makeFakeLocalStorage(){
  const store = {};
  return {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
  };
}
function checkTierLogic(percentUsed, localStorageImpl, dateKey){
  const YT_WARNING_TIERS = [50, 80, 95];
  for(let i = YT_WARNING_TIERS.length - 1; i >= 0; i--){
    const tier = YT_WARNING_TIERS[i];
    if(percentUsed < tier) continue;
    const warnedKey = `soundwave_yt_quota_warned_${tier}_${dateKey}`;
    if(localStorageImpl.getItem(warnedKey)) continue;
    localStorageImpl.setItem(warnedKey, '1');
    return tier;
  }
  return null;
}
{
  const ls = makeFakeLocalStorage();
  assertEqual(checkTierLogic(30, ls, '2026-01-01'), null, 'di bawah 50% belum memicu ambang mana pun');
  assertEqual(checkTierLogic(55, ls, '2026-01-01'), 50, 'melewati 50% pertama kali memicu ambang 50');
  assertEqual(checkTierLogic(55, ls, '2026-01-01'), null, 'tetap di 55% (sudah pernah 50%) tidak memicu ulang hari yang sama');
  assertEqual(checkTierLogic(85, ls, '2026-01-01'), 80, 'naik ke 85% memicu ambang 80 (baru), bukan 50 (sudah pernah)');
  assertEqual(checkTierLogic(97, ls, '2026-01-01'), 95, 'naik ke 97% memicu ambang 95 (tertinggi)');
  assertEqual(checkTierLogic(97, ls, '2026-01-02'), 95, 'tanggal PT berbeda (hari baru) me-reset status "sudah diberi tahu", ambang 95 bisa terpicu lagi');
}

/* ============================================================
   9. normalizeSearchQuery() — dipakai berdiri sendiri (di luar cache key)
   untuk memastikan query yang DIKIRIM ke YouTube API juga sudah rapi,
   bukan cuma untuk pembanding cache.
   ============================================================ */
console.log('\n[9] normalizeSearchQuery()');
assertEqual(normalizeSearchQuery('  Coldplay   Yellow  '), 'coldplay yellow', 'trim, lowercase, dan spasi ganda dirapikan jadi satu spasi');
assertEqual(normalizeSearchQuery('ColdPlay'), 'coldplay', 'kapitalisasi campuran dinormalisasi jadi lowercase');
assertEqual(normalizeSearchQuery(''), '', 'string kosong tetap kosong, tidak error');
assertEqual(normalizeSearchQuery(null), '', 'nilai null aman ditangani, tidak melempar error');

/* ============================================================
   10. applyAudioOnlyDisplay() — filter/sortir tampilan "Audio Only" dari
   hasil MENTAH, harus 100% murni (tidak mengubah array asli) supaya toggle
   berulang kali tidak korup data yang di-cache.
   ============================================================ */
console.log('\n[10] applyAudioOnlyDisplay()');
function applyAudioOnlyDisplay(rawResults, audioOnly){
  if(audioOnly) return rawResults.filter(t => t.isOfficialAudio);
  return rawResults.slice().sort((a, b) => (b.isOfficialAudio === true) - (a.isOfficialAudio === true));
}
{
  const raw = [
    { id: 'a', isOfficialAudio: false },
    { id: 'b', isOfficialAudio: true },
    { id: 'c', isOfficialAudio: false },
    { id: 'd', isOfficialAudio: true },
  ];
  const filtered = applyAudioOnlyDisplay(raw, true);
  assertEqual(filtered.map(t => t.id), ['b', 'd'], 'audioOnly=true hanya menyisakan item isOfficialAudio=true, urutan asli dipertahankan');

  const sorted = applyAudioOnlyDisplay(raw, false);
  assertEqual(sorted.map(t => t.id), ['b', 'd', 'a', 'c'], 'audioOnly=false menampilkan SEMUA item, official audio didahulukan (bukan difilter hilang)');

  assertEqual(raw.map(t => t.id), ['a', 'b', 'c', 'd'], 'array MENTAH asli tidak berubah urutan/isinya setelah dipanggil applyAudioOnlyDisplay (harus murni/non-mutating)');
}

/* ============================================================
   Ringkasan
   ============================================================ */
console.log(`\n${'='.repeat(40)}`);
console.log(`Total: ${passed + failed} tes — ${passed} lulus, ${failed} gagal`);
console.log('='.repeat(40));
process.exit(failed > 0 ? 1 : 0);
