import { YouTubeProvider } from './lib/providers/YouTubeProvider.js';
import { JamendoProvider } from './lib/providers/JamendoProvider.js';
import { cacheGet, cacheSet } from './lib/cache.js';
import { checkRateLimit, getClientIp } from './lib/rateLimiter.js';
import { recordYoutubeUsage, checkQuotaWarningTier } from './lib/quotaTracker.js';
import { buildCorsHeaders, handlePreflight } from './lib/cors.js';
import { logInfo, logWarn, logError } from './lib/logger.js';

/* ================================================================
   API GATEWAY — PRIORITAS 1 & 2 checklist.
   Alur: Browser -> Netlify Function (di sini) -> Cache -> Provider -> YouTube/Jamendo.

   Endpoint: GET/POST /.netlify/functions/search
   Query/body params: source ('youtube'|'jamendo'), q, duration, tags, pageToken

   TIDAK ADA API key yang pernah dikirim ke browser di jalur ini — key
   YouTube & Jamendo cuma ada di environment variable server (lihat
   netlify.toml & .env.example), sesuai PRIORITAS 4.
   ================================================================ */
const SEARCH_CACHE_TTL_SECONDS = 6 * 60 * 60; // 6 jam — sama seperti pertimbangan TTL versi frontend sebelumnya: katalog musik nyaris tidak berubah menit-ke-menit
const MAX_QUERY_LENGTH = 100;

function normalizeQuery(q){
  return String(q || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, MAX_QUERY_LENGTH);
}

function buildCacheKey(source, query, duration, tags, pageToken){
  return `search:${source}:${query}:${duration || ''}:${tags || ''}:${pageToken ?? 'first'}`;
}

function jsonResponse(statusCode, body, extraHeaders = {}){
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(body)
  };
}

export async function handler(event){
  const preflight = handlePreflight(event);
  if(preflight) return preflight;

  const { headers: corsHeaders, originAllowed } = buildCorsHeaders(event.headers.origin || event.headers.Origin);
  // Audit CORS: origin yang tidak dikenal TETAP diizinkan lewat (bukan hard-block
  // di sini) supaya request langsung/curl/Postman untuk debugging tidak mati total,
  // TAPI header Access-Control-Allow-Origin tidak akan disertakan untuk origin asing
  // itu — browser akan menolak membaca responsnya sendiri (proteksi sebenarnya ada
  // di sisi browser lewat CORS, ini standar & cukup untuk kasus publik seperti ini).
  if(!originAllowed) logWarn('cors.origin_not_allowlisted', { origin: event.headers.origin });

  const params = event.httpMethod === 'POST' ? JSON.parse(event.body || '{}') : (event.queryStringParameters || {});
  const source = params.source === 'youtube' ? 'youtube' : 'jamendo'; // default aman ke jamendo (kuota lebih longgar) kalau parameter tidak jelas
  const query = normalizeQuery(params.q);
  const duration = params.duration || '';
  const tags = params.tags || '';
  const pageToken = params.pageToken || undefined;

  if(!query){
    return jsonResponse(400, { error: 'Parameter q (query pencarian) wajib diisi.' }, corsHeaders);
  }

  const clientIp = getClientIp(event);
  const rateLimit = await checkRateLimit(clientIp);
  if(!rateLimit.allowed){
    logWarn('ratelimit.exceeded', { clientIp, current: rateLimit.current, limit: rateLimit.limit });
    return jsonResponse(429, {
      error: 'Terlalu banyak permintaan. Coba lagi sebentar lagi.',
      retryAfterSeconds: rateLimit.retryAfterSeconds
    }, { ...corsHeaders, 'Retry-After': String(rateLimit.retryAfterSeconds) });
  }

  const cacheKey = buildCacheKey(source, query, duration, tags, pageToken);
  const cached = await cacheGet(cacheKey);
  if(cached){
    logInfo('search.cache_hit', { source, query, clientIp });
    return jsonResponse(200, { ...cached, cached: true }, corsHeaders);
  }

  // Cek kuota SEBELUM memanggil YouTube (bukan cuma sesudah) untuk source=youtube —
  // kalau kuota bersama sudah habis, jangan buang-buang 1 request lagi ke Google
  // yang toh akan ditolak juga; langsung beri tahu client dengan jelas.
  if(source === 'youtube'){
    const { getYoutubeQuotaEstimate } = await import('./lib/quotaTracker.js');
    const estimate = await getYoutubeQuotaEstimate();
    if(estimate.remaining <= 0){
      logWarn('quota.exhausted', { clientIp });
      return jsonResponse(429, {
        error: 'Kuota pencarian YouTube untuk hari ini sudah habis. Coba sumber Indie (Jamendo), atau coba lagi besok.',
        quotaExhausted: true
      }, corsHeaders);
    }
  }

  try{
    const provider = source === 'youtube' ? new YouTubeProvider() : new JamendoProvider();
    if(!provider.isConfigured()){
      logError('provider.not_configured', new Error(`${source} provider belum dikonfigurasi`), { source });
      return jsonResponse(503, { error: `Layanan ${source} sedang tidak tersedia (belum dikonfigurasi server). Coba sumber lain.` }, corsHeaders);
    }

    const result = await provider.search(query, { duration, tags, pageToken });

    if(source === 'youtube' && result.quotaCost){
      await recordYoutubeUsage(result.quotaCost);
      const warning = await checkQuotaWarningTier();
      if(warning) result.quotaWarning = warning;
    }

    logInfo('search.provider_call', { source, query, resultCount: result.results?.length ?? 0, clientIp });

    // Jangan cache hasil kosong dari pencarian YOUTUBE terlalu lama — bisa jadi
    // typo user yang akan diperbaiki sebentar lagi. Hasil non-kosong tetap TTL penuh.
    const ttl = (result.results && result.results.length === 0) ? 300 : SEARCH_CACHE_TTL_SECONDS;
    await cacheSet(cacheKey, result, ttl);

    return jsonResponse(200, { ...result, cached: false }, corsHeaders);
  }catch(err){
    // Kalau error datang dari YouTube API SETELAH request terkirim (mis. error 400
    // karena parameter tidak valid), kuota TETAP kena biaya di sisi Google — catat
    // juga di kasus ini, jangan cuma di jalur sukses.
    if(source === 'youtube' && err.quotaCost){
      await recordYoutubeUsage(err.quotaCost).catch(() => {});
    }
    logError('search.provider_error', err, { source, query, clientIp });
    return jsonResponse(err.httpStatus || 500, {
      error: err.message || 'Terjadi kesalahan di server.',
      reason: err.reason || null
    }, corsHeaders);
  }
}
