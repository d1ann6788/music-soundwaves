/* ================================================================
   TEST BACKEND — mengetes search.js/browse.js/jamendo.js/health.js
   SUNGGUHAN (bukan reimplementasi logika seperti logic-tests.js),
   dengan `global.fetch` di-mock supaya tidak perlu API key YouTube/
   Jamendo asli maupun akun Upstash Redis asli. Cache & rate limiter
   otomatis jatuh ke fallback in-memory (lihat cache.js) karena env
   var UPSTASH_REDIS_REST_URL sengaja tidak diisi di sini — itu jalur
   yang PASTI dilalui developer sebelum sempat setup Upstash, jadi
   penting untuk dipastikan tetap benar-benar berfungsi.
   ================================================================ */
process.env.YOUTUBE_API_KEY = 'test-youtube-key';
process.env.JAMENDO_CLIENT_ID = 'test-jamendo-client-id';
process.env.ALLOWED_ORIGIN = 'http://localhost:8888';
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;

let passed = 0, failed = 0;
function assert(cond, msg){
  if(cond){ passed++; console.log(`  ✓ ${msg}`); }
  else{ failed++; console.error(`  ✗ GAGAL: ${msg}`); }
}
async function assertRejectsOrReturns(fn, msg){
  try{ await fn(); passed++; console.log(`  ✓ ${msg}`); }
  catch(e){ failed++; console.error(`  ✗ GAGAL: ${msg} (${e.message})`); }
}

// ---- Mock fetch: simulasikan respons YouTube & Jamendo tanpa network sungguhan ----
let youtubeCallCount = 0;
let jamendoCallCount = 0;
const originalFetch = global.fetch;
global.fetch = async (url, opts) => {
  const urlStr = String(url);
  if(urlStr.includes('googleapis.com/youtube')){
    youtubeCallCount++;
    return {
      ok: true, status: 200,
      json: async () => ({
        items: [
          { id: { videoId: 'abc123' }, snippet: { title: 'Test Song', channelTitle: 'Test Artist - Topic', thumbnails: { medium: { url: 'https://img/thumb.jpg' } } } },
          { id: { videoId: 'def456' }, snippet: { title: 'Test Song Live', channelTitle: 'Some Channel', thumbnails: { default: { url: 'https://img/thumb2.jpg' } } } }
        ],
        nextPageToken: 'PAGE2TOKEN'
      })
    };
  }
  if(urlStr.includes('api.jamendo.com')){
    jamendoCallCount++;
    return {
      ok: true, status: 200,
      json: async () => ({
        headers: { status: 'success' },
        results: Array.from({length: 24}, (_, i) => ({
          id: String(i), name: `Jamendo Track ${i}`, artist_name: 'Indie Artist',
          image: 'https://img/jamendo.jpg', audio: 'https://audio/jamendo.mp3',
          audiodownload_allowed: false, musicinfo: { tags: { genres: ['pop'] } }, duration: 180
        }))
      })
    };
  }
  throw new Error(`URL tidak diharapkan dalam test: ${urlStr}`);
};

function fakeEvent({ method = 'GET', query = {}, origin = 'http://localhost:8888' } = {}){
  return {
    httpMethod: method,
    headers: { origin },
    queryStringParameters: query,
    body: method === 'POST' ? JSON.stringify(query) : null
  };
}

async function run(){
  console.log('\n=== TEST BACKEND: search.js, browse.js, jamendo.js, health.js ===\n');

  const { handler: searchHandler } = await import('../netlify/functions/search.js');
  const { handler: browseHandler } = await import('../netlify/functions/browse.js');
  const { handler: jamendoHandler } = await import('../netlify/functions/jamendo.js');
  const { handler: healthHandler } = await import('../netlify/functions/health.js');
  const { _resetInMemoryStoreForTests } = await import('../netlify/functions/lib/cache.js');

  console.log('[1] /api/search — Jamendo');
  _resetInMemoryStoreForTests();
  {
    const res = await searchHandler(fakeEvent({ query: { source: 'jamendo', q: 'coldplay' } }));
    const body = JSON.parse(res.body);
    assert(res.statusCode === 200, 'status 200 untuk pencarian Jamendo valid');
    assert(Array.isArray(body.results) && body.results.length === 24, 'mengembalikan 24 hasil dari mock Jamendo');
    assert(body.cached === false, 'request pertama TIDAK dari cache');
  }

  console.log('\n[2] /api/search — cache HIT pada request kedua dengan query identik');
  {
    jamendoCallCount = 0;
    const res = await searchHandler(fakeEvent({ query: { source: 'jamendo', q: 'coldplay' } }));
    const body = JSON.parse(res.body);
    assert(body.cached === true, 'request kedua dengan query SAMA PERSIS harus cache HIT');
    assert(jamendoCallCount === 0, 'cache HIT tidak boleh memanggil Jamendo API sama sekali lagi');
  }

  console.log('\n[3] /api/search — normalisasi query (kapitalisasi/spasi beda tetap cache HIT)');
  {
    jamendoCallCount = 0;
    const res = await searchHandler(fakeEvent({ query: { source: 'jamendo', q: '  ColdPlay  ' } }));
    const body = JSON.parse(res.body);
    assert(body.cached === true, 'query "  ColdPlay  " harus cache HIT dari cache "coldplay" (normalisasi query di backend)');
  }

  console.log('\n[4] /api/search — YouTube, quota tercatat setelah 1 panggilan');
  _resetInMemoryStoreForTests();
  {
    youtubeCallCount = 0;
    const res = await searchHandler(fakeEvent({ query: { source: 'youtube', q: 'coldplay yellow' } }));
    const body = JSON.parse(res.body);
    assert(res.statusCode === 200, 'status 200 untuk pencarian YouTube valid');
    assert(youtubeCallCount === 1, 'request pertama HARUS memanggil YouTube API tepat 1 kali');
    assert(body.results.length === 2, 'mengembalikan 2 hasil dari mock YouTube');
    assert(body.results.some(r => r.isOfficialAudio === true), 'mendeteksi channel "- Topic" sebagai isOfficialAudio=true');

    const { getYoutubeQuotaEstimate } = await import('../netlify/functions/lib/quotaTracker.js');
    const estimate = await getYoutubeQuotaEstimate();
    assert(estimate.used === 100, `kuota tercatat 100 unit setelah 1x search.list (didapat: ${estimate.used})`);
  }

  console.log('\n[5] /api/search — cache HIT YouTube tidak menambah kuota lagi');
  {
    youtubeCallCount = 0;
    const res = await searchHandler(fakeEvent({ query: { source: 'youtube', q: 'coldplay yellow' } }));
    const body = JSON.parse(res.body);
    assert(body.cached === true, 'query YouTube identik harus cache HIT');
    assert(youtubeCallCount === 0, 'cache HIT tidak boleh memanggil YouTube API lagi');
    const { getYoutubeQuotaEstimate } = await import('../netlify/functions/lib/quotaTracker.js');
    const estimate = await getYoutubeQuotaEstimate();
    assert(estimate.used === 100, 'kuota TIDAK bertambah lagi setelah cache HIT (tetap 100, bukan 200)');
  }

  console.log('\n[6] /api/search — parameter q kosong ditolak (400)');
  {
    const res = await searchHandler(fakeEvent({ query: { source: 'jamendo', q: '' } }));
    assert(res.statusCode === 400, 'query kosong harus ditolak dengan 400, bukan diteruskan ke provider');
  }

  console.log('\n[7] /api/search — rate limiter memblokir setelah melewati batas');
  _resetInMemoryStoreForTests();
  {
    let blockedSeen = false;
    for(let i = 0; i < 25; i++){
      const res = await searchHandler(fakeEvent({ query: { source: 'jamendo', q: `query-unik-${i}` } }));
      if(res.statusCode === 429){ blockedSeen = true; break; }
    }
    assert(blockedSeen, '21+ request berbeda dalam 1 menit dari 1 IP yang sama harus kena rate limit (429)');
  }

  console.log('\n[8] /api/search — CORS: origin tidak diizinkan tidak dapat header Allow-Origin');
  _resetInMemoryStoreForTests();
  {
    const res = await searchHandler(fakeEvent({ query: { source: 'jamendo', q: 'test-cors' }, origin: 'https://situs-asing-jahat.com' }));
    assert(!res.headers['Access-Control-Allow-Origin'], 'origin di luar ALLOWED_ORIGIN tidak boleh dapat header CORS Allow-Origin');
  }
  {
    const res = await searchHandler(fakeEvent({ query: { source: 'jamendo', q: 'test-cors-2' }, origin: 'http://localhost:8888' }));
    assert(res.headers['Access-Control-Allow-Origin'] === 'http://localhost:8888', 'origin yang terdaftar di ALLOWED_ORIGIN harus dapat header CORS Allow-Origin');
  }

  console.log('\n[9] /api/browse — mode trending & genre');
  _resetInMemoryStoreForTests();
  {
    const res1 = await browseHandler(fakeEvent({ query: { mode: 'trending', limit: '5' } }));
    assert(res1.statusCode === 200, 'mode=trending mengembalikan 200');
    const res2 = await browseHandler(fakeEvent({ query: { mode: 'genre', tag: 'pop' } }));
    assert(res2.statusCode === 200, 'mode=genre dengan tag mengembalikan 200');
    const res3 = await browseHandler(fakeEvent({ query: { mode: 'genre' } }));
    assert(res3.statusCode === 400, 'mode=genre TANPA tag ditolak 400');
  }

  console.log('\n[10] /api/jamendo — passthrough generik untuk artist_name/id');
  _resetInMemoryStoreForTests();
  {
    const res = await jamendoHandler(fakeEvent({ query: { artist_name: 'Indie Artist' } }));
    assert(res.statusCode === 200, 'passthrough artist_name mengembalikan 200');
    const res2 = await jamendoHandler(fakeEvent({ query: {} }));
    assert(res2.statusCode === 400, 'passthrough tanpa parameter apa pun ditolak 400');
  }

  console.log('\n[11] /api/health — melaporkan status komponen');
  {
    const res = await healthHandler(fakeEvent({}));
    const body = JSON.parse(res.body);
    assert(body.checks.youtubeKeyConfigured === true, 'health check mendeteksi YOUTUBE_API_KEY terisi (dari mock env)');
    assert(body.checks.redisConfigured === false, 'health check mendeteksi Redis TIDAK dikonfigurasi (sesuai env test)');
    assert(body.checks.cacheWorking === true, 'cache fallback in-memory tetap terdeteksi "working" walau Redis belum dikonfigurasi');
  }

  console.log('\n[12] Preflight OPTIONS ditangani tanpa memanggil provider');
  {
    youtubeCallCount = 0; jamendoCallCount = 0;
    const res = await searchHandler(fakeEvent({ method: 'OPTIONS', query: {} }));
    assert(res.statusCode === 204, 'preflight OPTIONS mengembalikan 204');
    assert(youtubeCallCount === 0 && jamendoCallCount === 0, 'preflight tidak memanggil provider apa pun');
  }

  global.fetch = originalFetch;

  console.log(`\n${'='.repeat(50)}`);
  console.log(`HASIL BACKEND TEST: ${passed} lulus, ${failed} gagal dari ${passed + failed} total`);
  console.log('='.repeat(50));
  if(failed > 0) process.exit(1);
}

run().catch(err => { console.error('Test backend gagal dijalankan:', err); process.exit(1); });
