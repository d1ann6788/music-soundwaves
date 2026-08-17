#!/usr/bin/env node
/* ================================================================
   LOAD TESTING (PRIORITAS 6) — mensimulasikan beban pencarian ke
   backend yang SUDAH DI-DEPLOY (bukan lokal — Netlify Functions perlu
   `netlify dev` atau environment live untuk diuji beban realistis,
   sandbox development ini tidak menjalankan server HTTP persisten).

   CARA PAKAI:
     BASE_URL=https://soundwave-anda.netlify.app node scripts/load-test.js
     BASE_URL=http://localhost:8888 node scripts/load-test.js   # dengan `netlify dev` jalan di terminal lain

   Skenario yang disimulasikan meniru pola pemakaian nyata dari audit
   sebelumnya (bukan cuma spam 1 endpoint yang sama — itu tidak
   representatif karena cache akan membuatnya terlihat lebih cepat dari
   kenyataan): campuran query UNIK (cache miss, jalur terberat — benar-benar
   memanggil YouTube/Jamendo) dan query BERULANG (cache hit, jalur ringan).
   ================================================================ */
import autocannon from 'autocannon';

const BASE_URL = process.env.BASE_URL || 'http://localhost:8888';
const DURATION_SECONDS = Number(process.env.LOAD_TEST_DURATION) || 30;
const CONNECTIONS = Number(process.env.LOAD_TEST_CONNECTIONS) || 50;

// 80% query dari daftar TETAP (akan jadi cache HIT setelah request pertama —
// mensimulasikan lagu-lagu populer yang dicari banyak orang) + 20% query
// UNIK per-request (SELALU cache MISS — mensimulasikan pencarian yang jarang/
// typo/lagu obscure). Rasio 80/20 ini asumsi realistis untuk aplikasi musik
// (efek "long tail" tapi mayoritas pencarian tetap ke lagu populer) — SESUAIKAN
// angka ini kalau Anda punya data pemakaian nyata nanti.
const POPULAR_QUERIES = ['coldplay', 'ed sheeran', 'dua lipa', 'bruno mars', 'the weeknd', 'billie eilish'];
let uniqueCounter = 0;

function pickQuery(){
  if(Math.random() < 0.8) return POPULAR_QUERIES[Math.floor(Math.random() * POPULAR_QUERIES.length)];
  uniqueCounter++;
  return `unique-query-${uniqueCounter}-${Date.now()}`;
}

async function runScenario(name, path){
  console.log(`\n${'='.repeat(60)}\nSKENARIO: ${name}\n${'='.repeat(60)}`);
  const result = await autocannon({
    url: `${BASE_URL}${path}`,
    connections: CONNECTIONS,
    duration: DURATION_SECONDS,
    setupClient: (client) => {
      client.setHeaders({}); // placeholder — autocannon generate request baru tiap kali lewat requests[] di bawah, bukan di sini
    },
    requests: [{
      method: 'GET',
      setupRequest: (req) => {
        const q = pickQuery();
        req.path = `${path}?source=jamendo&q=${encodeURIComponent(q)}`;
        return req;
      }
    }]
  });
  autocannon.printResult(result);
  return result;
}

async function main(){
  console.log(`Target: ${BASE_URL}`);
  console.log(`Durasi per skenario: ${DURATION_SECONDS} detik, ${CONNECTIONS} koneksi paralel`);
  console.log('\nCATATAN: jalankan skenario ini terhadap backend yang SUDAH punya');
  console.log('JAMENDO_CLIENT_ID terkonfigurasi (Jamendo dipilih untuk load test karena');
  console.log('kuotanya jauh lebih longgar dari YouTube — load test terhadap YouTube');
  console.log('beneran akan langsung menghabiskan kuota harian dalam hitungan detik!\n');

  const searchResult = await runScenario('Pencarian /api/search (campuran cache hit/miss)', '/api/search');

  console.log(`\n${'='.repeat(60)}\nRINGKASAN BOTTLENECK\n${'='.repeat(60)}`);
  console.log(`Request/detik rata-rata: ${searchResult.requests.average}`);
  console.log(`Latency p99: ${searchResult.latency.p99}ms`);
  console.log(`Error: ${searchResult.errors}, Timeout: ${searchResult.timeouts}, Non-2xx: ${searchResult.non2xx}`);

  if(searchResult.non2xx > 0){
    console.log('\n⚠ Ada respons non-2xx — kemungkinan besar 429 dari rate limiter');
    console.log('  (lihat netlify/functions/lib/rateLimiter.js, default 20 req/menit/IP).');
    console.log('  Ini WAJAR di load test (semua request datang dari 1 IP mesin load-test),');
    console.log('  BUKAN indikasi bug — di produksi, trafik datang dari BANYAK IP berbeda.');
  }
}

main().catch(err => { console.error('Load test gagal dijalankan:', err); process.exit(1); });
