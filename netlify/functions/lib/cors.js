/* ================================================================
   AUDIT CORS (PRIORITAS 4)
   SEBELUM: tidak relevan — frontend memanggil YouTube/Jamendo LANGSUNG
   dari browser, jadi CORS diatur oleh Google/Jamendo (mereka mengizinkan
   permintaan dari origin manapun untuk endpoint publik ini, itu sebabnya
   BYOK di browser bisa jalan sama sekali).

   SEKARANG: karena ada backend milik kita sendiri, KITA yang harus
   mengatur CORS gateway ini — dan defaultnya harus RESTRIKTIF, bukan '*'.
   Kalau dibiarkan '*' (Access-Control-Allow-Origin: *), situs MANA PUN
   di internet bisa memanggil backend kita dan memakai kuota YouTube
   bersama kita tanpa izin — ini justru celah keamanan BARU yang tidak
   ada di versi BYOK lama (di versi lama, kuota yang dicuri paling banter
   ya kuota milik si pencuri sendiri).

   ALLOWED_ORIGIN diisi lewat environment variable (bisa multi origin,
   dipisah koma) — isi dengan domain Netlify produksi Anda + domain
   custom kalau ada, dan localhost untuk development.
   ================================================================ */
function getAllowedOrigins(){
  const raw = process.env.ALLOWED_ORIGIN || 'http://localhost:8888';
  return raw.split(',').map(s => s.trim()).filter(Boolean);
}

export function buildCorsHeaders(requestOrigin){
  const allowed = getAllowedOrigins();
  const isWildcard = allowed.includes('*');
  const originAllowed = isWildcard || (requestOrigin && allowed.includes(requestOrigin));

  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin' // penting: beri tahu cache/CDN bahwa respons berbeda tergantung header Origin, supaya tidak salah cache lintas-origin
  };
  if(originAllowed){
    headers['Access-Control-Allow-Origin'] = isWildcard ? '*' : requestOrigin;
  }
  return { headers, originAllowed };
}

export function handlePreflight(event){
  if(event.httpMethod !== 'OPTIONS') return null;
  const { headers } = buildCorsHeaders(event.headers.origin || event.headers.Origin);
  return { statusCode: 204, headers, body: '' };
}
