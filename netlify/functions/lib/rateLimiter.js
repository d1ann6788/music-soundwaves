import { cacheIncr } from './cache.js';

/* ================================================================
   RATE LIMITER per-IP — PENTING SEKALI kalau kuota YouTube sekarang
   DIBAGI BERSAMA lewat 1 key server (lihat catatan trade-off di
   README-backend.md): tanpa ini, 1 user (sengaja atau lewat bug
   client, mis. loop tak sengaja) bisa menghabiskan SELURUH kuota
   10.000 unit/hari (~100 pencarian) milik SEMUA pengguna app hanya
   dari 1 device dalam hitungan menit.

   Implementasi: fixed-window counter per IP per menit, disimpan lewat
   cacheIncr() (Redis INCR+EXPIRE atomik, atau in-memory fallback).
   Fixed-window dipilih (bukan sliding window/token bucket presisi)
   karena jauh lebih sederhana untuk diimplementasikan tanpa dependency
   tambahan, dan cukup akurat untuk kebutuhan "cegah 1 IP memborong
   kuota" — bukan untuk rate-limiting presisi tinggi ala API publik.
   ================================================================ */
const WINDOW_SECONDS = 60;
const DEFAULT_MAX_PER_WINDOW = 20; // 20 pencarian/menit/IP — jauh di atas kebutuhan wajar 1 user manusia, cukup ketat untuk cegah abuse otomatis

export async function checkRateLimit(clientIp, maxPerWindow = DEFAULT_MAX_PER_WINDOW){
  const windowId = Math.floor(Date.now() / 1000 / WINDOW_SECONDS);
  const key = `ratelimit:${clientIp}:${windowId}`;
  const count = await cacheIncr(key, WINDOW_SECONDS);
  return {
    allowed: count <= maxPerWindow,
    current: count,
    limit: maxPerWindow,
    retryAfterSeconds: WINDOW_SECONDS - (Math.floor(Date.now() / 1000) % WINDOW_SECONDS)
  };
}

/**
 * Ekstrak IP client dari event Netlify Function. Netlify menaruhnya di header
 * `x-nf-client-connection-ip`; fallback ke `x-forwarded-for` untuk lingkungan
 * lain (mis. testing lokal lewat netlify dev / proxy lain).
 */
export function getClientIp(event){
  return event.headers['x-nf-client-connection-ip']
    || (event.headers['x-forwarded-for'] || '').split(',')[0].trim()
    || 'unknown';
}
