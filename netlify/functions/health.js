import { _isUsingRealRedis, cacheSet, cacheGet } from './lib/cache.js';
import { buildCorsHeaders, handlePreflight } from './lib/cors.js';

/* ================================================================
   HEALTH CHECK — PRIORITAS 6 (MONITORING).
   Dipakai oleh layanan uptime monitoring eksternal (UptimeRobot,
   Better Uptime, Checkly, dst — semuanya punya tier gratis yang cukup
   untuk cek endpoint ini tiap beberapa menit). Mengembalikan status
   tiap komponen backend supaya kalau ada yang down, Anda tahu KOMPONEN
   MANA, bukan cuma "backend error" generik.
   ================================================================ */
export async function handler(event){
  const preflight = handlePreflight(event);
  if(preflight) return preflight;
  const { headers: corsHeaders } = buildCorsHeaders(event.headers.origin || event.headers.Origin);

  const checks = {
    youtubeKeyConfigured: !!process.env.YOUTUBE_API_KEY,
    jamendoKeyConfigured: !!process.env.JAMENDO_CLIENT_ID,
    redisConfigured: _isUsingRealRedis(),
  };

  let cacheWorking = false;
  try{
    const testKey = `health-check:${Date.now()}`;
    await cacheSet(testKey, 'ok', 30);
    cacheWorking = (await cacheGet(testKey)) === 'ok';
  }catch(e){ cacheWorking = false; }
  checks.cacheWorking = cacheWorking;

  const allHealthy = checks.cacheWorking && (checks.youtubeKeyConfigured || checks.jamendoKeyConfigured);

  return {
    statusCode: allHealthy ? 200 : 503,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
    body: JSON.stringify({
      status: allHealthy ? 'healthy' : 'degraded',
      timestamp: new Date().toISOString(),
      checks
    })
  };
}
