import { JamendoProvider } from './lib/providers/JamendoProvider.js';
import { cacheGet, cacheSet } from './lib/cache.js';
import { buildCorsHeaders, handlePreflight } from './lib/cors.js';
import { logInfo, logError } from './lib/logger.js';

/* ================================================================
   BROWSE — endpoint terpisah dari /search untuk kebutuhan yang bukan
   "pencarian dengan query dari user" (fetchByGenre/fetchTrending di
   app-api.js). Dipisah dari search.js supaya semantiknya jelas (tidak
   ada rate-limit/quota-check YouTube di sini karena memang cuma Jamendo,
   yang kuotanya jauh lebih longgar) dan cache TTL bisa beda (1 jam,
   lebih pendek dari search 6 jam, karena "trending" wajar berubah
   lebih sering daripada hasil pencarian query spesifik).
   ================================================================ */
const BROWSE_CACHE_TTL_SECONDS = 60 * 60; // 1 jam

function jsonResponse(statusCode, body, extraHeaders = {}){
  return { statusCode, headers: { 'Content-Type': 'application/json', ...extraHeaders }, body: JSON.stringify(body) };
}

export async function handler(event){
  const preflight = handlePreflight(event);
  if(preflight) return preflight;
  const { headers: corsHeaders } = buildCorsHeaders(event.headers.origin || event.headers.Origin);

  const params = event.queryStringParameters || {};
  const mode = params.mode === 'genre' ? 'genre' : 'trending';
  const tag = (params.tag || '').trim();
  const limit = Math.min(Math.max(Number(params.limit) || 12, 1), 50); // dibatasi 1-50, jangan sampai client bisa minta 10000 sekaligus

  if(mode === 'genre' && !tag){
    return jsonResponse(400, { error: 'Parameter tag wajib diisi untuk mode=genre', results: [] }, corsHeaders);
  }

  const cacheKey = `browse:${mode}:${tag}:${limit}`;
  const cached = await cacheGet(cacheKey);
  if(cached){
    logInfo('browse.cache_hit', { mode, tag });
    return jsonResponse(200, { results: cached, cached: true }, corsHeaders);
  }

  try{
    const provider = new JamendoProvider();
    if(!provider.isConfigured()){
      return jsonResponse(503, { error: 'Layanan Jamendo belum dikonfigurasi server.', results: [] }, corsHeaders);
    }
    const results = mode === 'genre' ? await provider.byGenre(tag, limit) : await provider.trending(limit);
    await cacheSet(cacheKey, results, BROWSE_CACHE_TTL_SECONDS);
    logInfo('browse.provider_call', { mode, tag, resultCount: results.length });
    return jsonResponse(200, { results, cached: false }, corsHeaders);
  }catch(err){
    logError('browse.provider_error', err, { mode, tag });
    return jsonResponse(500, { error: err.message || 'Terjadi kesalahan di server.', results: [] }, corsHeaders);
  }
}
