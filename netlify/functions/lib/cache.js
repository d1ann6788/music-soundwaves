/* ================================================================
   LAPISAN CACHE — Redis (via Upstash REST API) dengan fallback
   in-memory otomatis.

   KENAPA UPSTASH (bukan Redis biasa via TCP): Netlify Functions
   adalah lingkungan serverless yang tidak selalu punya koneksi TCP
   persisten yang murah/stabil ke Redis tradisional. Upstash Redis
   diakses lewat HTTP REST, cocok untuk serverless, dan tier gratisnya
   cukup untuk memulai. Kalau Anda pakai Redis Cloud/ElastiCache biasa,
   ganti implementasi `redisGet`/`redisSet` di bawah dengan client
   `ioredis` — struktur module ini sudah dipisah supaya penggantian itu
   tidak menyentuh kode pemanggil (providers/search.js).

   FALLBACK IN-MEMORY: kalau env var UPSTASH_REDIS_REST_URL /
   UPSTASH_REDIS_REST_TOKEN belum diisi (mis. saat development lokal
   atau belum sempat setup Upstash), cache otomatis jatuh ke Map()
   in-memory per-instance function. Ini BUKAN pengganti sungguhan untuk
   produksi (tidak dibagi antar-instance/cold-start Netlify Function
   yang berbeda), tapi membuat seluruh sistem tetap BISA JALAN dan
   DIUJI tanpa harus punya akun Upstash dulu — search tetap berfungsi,
   cuma cache hit-rate lintas-instance jadi 0% sampai Redis asli
   dikonfigurasi. Ini prioritas KRITIS untuk diisi sebelum produksi
   sungguhan (lihat README-backend.md bagian "Setup Produksi").
   ================================================================ */

const inMemoryStore = new Map(); // key -> { value, expiresAt }

function isRedisConfigured(){
  return !!(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

async function redisCommand(...command){
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  const res = await fetch(`${url}/${command.map(encodeURIComponent).join('/')}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if(!res.ok) throw new Error(`Upstash Redis HTTP ${res.status}`);
  const data = await res.json();
  return data.result;
}

function cleanupInMemory(){
  const now = Date.now();
  for(const [k, v] of inMemoryStore.entries()){
    if(v.expiresAt <= now) inMemoryStore.delete(k);
  }
}

/**
 * Ambil nilai dari cache. Mengembalikan `null` kalau tidak ada / kedaluwarsa.
 */
export async function cacheGet(key){
  if(isRedisConfigured()){
    try{
      const raw = await redisCommand('GET', key);
      return raw ? JSON.parse(raw) : null;
    }catch(err){
      // Redis gagal (timeout, quota Upstash habis, dsb) — JANGAN gagalkan seluruh
      // request pencarian gara-gara cache down. Turun ke in-memory sebagai fallback
      // darurat, dan catat lewat logger di pemanggil (search.js) supaya kelihatan di
      // monitoring, bukan diam-diam.
      console.error('[cache] Redis GET gagal, fallback ke in-memory:', err.message);
    }
  }
  cleanupInMemory();
  const entry = inMemoryStore.get(key);
  if(!entry || entry.expiresAt <= Date.now()) return null;
  return entry.value;
}

/**
 * Simpan nilai ke cache dengan TTL (detik).
 */
export async function cacheSet(key, value, ttlSeconds){
  if(isRedisConfigured()){
    try{
      await redisCommand('SET', key, JSON.stringify(value), 'EX', String(ttlSeconds));
      return;
    }catch(err){
      console.error('[cache] Redis SET gagal, fallback ke in-memory:', err.message);
    }
  }
  inMemoryStore.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
}

/**
 * Hapus 1 key dari cache (dipakai untuk invalidasi manual, mis. lewat endpoint admin).
 */
export async function cacheDelete(key){
  if(isRedisConfigured()){
    try{ await redisCommand('DEL', key); return; }
    catch(err){ console.error('[cache] Redis DEL gagal:', err.message); }
  }
  inMemoryStore.delete(key);
}

/**
 * Increment counter atomik (dipakai untuk rate limiter & quota tracker).
 * Mengembalikan nilai counter SETELAH increment. Kalau key belum ada, mulai dari 0.
 */
export async function cacheIncr(key, ttlSeconds){
  return cacheIncrBy(key, 1, ttlSeconds);
}

/**
 * Sama seperti cacheIncr tapi dengan jumlah increment sembarang (mis. +100 sekali
 * panggil untuk quota tracker, bukan +1 dipanggil 100x). Redis punya INCRBY
 * asli untuk ini; fallback in-memory mensimulasikannya secara setara.
 */
export async function cacheIncrBy(key, amount, ttlSeconds){
  if(isRedisConfigured()){
    try{
      const val = await redisCommand('INCRBY', key, String(amount));
      if(val === amount) await redisCommand('EXPIRE', key, String(ttlSeconds)); // set TTL cuma sekali, saat key baru dibuat (val===amount berarti ini increment pertama dari 0)
      return val;
    }catch(err){
      console.error('[cache] Redis INCRBY gagal, fallback ke in-memory:', err.message);
    }
  }
  cleanupInMemory();
  const entry = inMemoryStore.get(key);
  const current = (entry && entry.expiresAt > Date.now()) ? entry.value : 0;
  const next = current + amount;
  inMemoryStore.set(key, { value: next, expiresAt: (entry && entry.expiresAt > Date.now()) ? entry.expiresAt : Date.now() + ttlSeconds * 1000 });
  return next;
}

export function _isUsingRealRedis(){ return isRedisConfigured(); }
// Diekspos KHUSUS untuk unit test (reset state in-memory antar-test case) —
// tidak dipakai di kode produksi manapun.
export function _resetInMemoryStoreForTests(){ inMemoryStore.clear(); }
