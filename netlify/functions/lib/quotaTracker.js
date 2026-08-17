import { cacheIncrBy, cacheGet, cacheSet } from './cache.js';

/* ================================================================
   QUOTA TRACKER — versi SERVER-SIDE dari yang dulu ada di app-core.js
   (localStorage per-browser). Sekarang kuota YouTube DIBAGI BERSAMA
   oleh seluruh pengguna (1 key server), jadi trackernya juga harus
   pindah ke tempat yang dibagi bersama (cache Redis/in-memory server),
   BUKAN localStorage per-device lagi — kalau tetap di localStorage,
   setiap device akan mengira dia punya kuota sendiri 10.000 unit
   padahal semuanya memakai 1 key yang sama.
   ================================================================ */
const YT_DAILY_UNIT_BUDGET = Number(process.env.YOUTUBE_DAILY_UNIT_BUDGET) || 10000;
const WARNING_TIERS = [50, 80, 95];
const SECONDS_IN_DAY = 24 * 60 * 60;

function quotaDateKeyPT(){
  const nowPT = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
  return nowPT.toISOString().slice(0, 10);
}

export async function recordYoutubeUsage(units){
  const key = `yt-quota:${quotaDateKeyPT()}`;
  // TTL 25 jam (bukan pas 24 jam) sengaja diberi sedikit slack supaya counter
  // tidak hilang tepat di detik pergantian hari akibat jitter waktu antara
  // server cache dan perhitungan tanggal PT di atas.
  return cacheIncrBy(key, units, SECONDS_IN_DAY + 3600);
}

export async function getYoutubeQuotaEstimate(){
  const key = `yt-quota:${quotaDateKeyPT()}`;
  const used = Number(await cacheGet(key)) || 0;
  return {
    used,
    budget: YT_DAILY_UNIT_BUDGET,
    remaining: Math.max(0, YT_DAILY_UNIT_BUDGET - used),
    percentUsed: Math.min(100, Math.round(used / YT_DAILY_UNIT_BUDGET * 100))
  };
}

export async function checkQuotaWarningTier(){
  const estimate = await getYoutubeQuotaEstimate();
  const dateKey = quotaDateKeyPT();
  for(let i = WARNING_TIERS.length - 1; i >= 0; i--){
    const tier = WARNING_TIERS[i];
    if(estimate.percentUsed < tier) continue;
    const warnedKey = `yt-quota-warned:${tier}:${dateKey}`;
    const alreadyWarned = await cacheGet(warnedKey);
    if(alreadyWarned) continue;
    await cacheSet(warnedKey, true, SECONDS_IN_DAY);
    return { tier, ...estimate };
  }
  return null;
}
