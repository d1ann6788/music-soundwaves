import { getYoutubeQuotaEstimate } from './lib/quotaTracker.js';
import { buildCorsHeaders, handlePreflight } from './lib/cors.js';

/* ================================================================
   QUOTA STATUS — endpoint publik ringan yang dipanggil FRONTEND untuk
   menampilkan indikator "kuota YouTube tersisa X%" ke user, sekaligus
   berguna untuk MONITORING (PRIORITAS 6) kalau di-poll dari dashboard
   eksternal. Tidak butuh autentikasi karena datanya cuma angka agregat
   (tidak per-user, tidak sensitif) — lihat audit autentikasi di
   README-backend.md untuk endpoint mana saja yang MEMANG butuh auth.
   ================================================================ */
export async function handler(event){
  const preflight = handlePreflight(event);
  if(preflight) return preflight;
  const { headers: corsHeaders } = buildCorsHeaders(event.headers.origin || event.headers.Origin);

  const estimate = await getYoutubeQuotaEstimate();
  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
    body: JSON.stringify(estimate)
  };
}
