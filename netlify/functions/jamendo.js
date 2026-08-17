import { JamendoProvider } from './lib/providers/JamendoProvider.js';
import { cacheGet, cacheSet } from './lib/cache.js';
import { checkRateLimit, getClientIp } from './lib/rateLimiter.js';
import { buildCorsHeaders, handlePreflight } from './lib/cors.js';
import { logInfo, logError, logWarn } from './lib/logger.js';

/* ================================================================
   JAMENDO PASSTHROUGH GENERIK — dipakai untuk kebutuhan yang bukan
   "pencarian query teks dari kolom cari" (itu sudah ditangani search.js).
   Ini mencakup: halaman artis (artist_name), "lagu terkait" (artist_name/
   tags), radio mode (artist_name+tags kombinasi), dan ambil 1 track by id
   (untuk shared link / muat ulang track yang sudah di-like).

   ALLOWLIST PARAMETER: sengaja DIBATASI ke daftar param yang benar-benar
   dipakai frontend (bukan meneruskan APA PUN dari query string client
   mentah-mentah ke Jamendo) — supaya endpoint ini tidak bisa disalahgunakan
   jadi proxy generik ke seluruh permukaan API Jamendo tanpa kontrol.
   ================================================================ */
const ALLOWED_PARAMS = ['artist_name', 'tags', 'id', 'limit', 'order'];
const CACHE_TTL_SECONDS = 30 * 60; // 30 menit — lebih pendek dari /search (data artis/radio lebih baik agak segar)

function jsonResponse(statusCode, body, extraHeaders = {}){
  return { statusCode, headers: { 'Content-Type': 'application/json', ...extraHeaders }, body: JSON.stringify(body) };
}

export async function handler(event){
  const preflight = handlePreflight(event);
  if(preflight) return preflight;
  const { headers: corsHeaders } = buildCorsHeaders(event.headers.origin || event.headers.Origin);

  const rawParams = event.queryStringParameters || {};
  const params = {};
  for(const key of ALLOWED_PARAMS){
    if(rawParams[key] !== undefined && rawParams[key] !== '') params[key] = rawParams[key];
  }
  if(Object.keys(params).length === 0){
    return jsonResponse(400, { error: 'Minimal 1 parameter (artist_name/tags/id) wajib diisi.', results: [] }, corsHeaders);
  }
  // limit dibatasi wajar (1-50) supaya tidak ada yang minta ribuan track sekaligus
  if(params.limit) params.limit = String(Math.min(Math.max(Number(params.limit) || 12, 1), 50));

  const clientIp = getClientIp(event);
  const rateLimit = await checkRateLimit(clientIp, 40); // sedikit lebih longgar dari /search (40/menit) karena Jamendo kuotanya jauh lebih besar & endpoint ini sering dipanggil beberapa kali sekaligus (radio mode)
  if(!rateLimit.allowed){
    logWarn('jamendo.ratelimit_exceeded', { clientIp });
    return jsonResponse(429, { error: 'Terlalu banyak permintaan. Coba lagi sebentar lagi.', results: [] }, { ...corsHeaders, 'Retry-After': String(rateLimit.retryAfterSeconds) });
  }

  const cacheKey = `jamendo-raw:${JSON.stringify(params)}`;
  const cached = await cacheGet(cacheKey);
  if(cached){
    logInfo('jamendo.cache_hit', { params });
    return jsonResponse(200, { ...cached, cached: true }, corsHeaders);
  }

  try{
    const provider = new JamendoProvider();
    if(!provider.isConfigured()){
      return jsonResponse(503, { error: 'Layanan Jamendo belum dikonfigurasi server.', results: [] }, corsHeaders);
    }
    const result = await provider.raw(params);
    await cacheSet(cacheKey, result, CACHE_TTL_SECONDS);
    logInfo('jamendo.provider_call', { params, resultCount: result.results?.length ?? 0 });
    return jsonResponse(200, { ...result, cached: false }, corsHeaders);
  }catch(err){
    logError('jamendo.provider_error', err, { params });
    return jsonResponse(500, { error: err.message || 'Terjadi kesalahan di server.', code: err.code, results: [] }, corsHeaders);
  }
}
