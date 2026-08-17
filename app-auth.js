/* ================================================================
   AUTENTIKASI & SINKRONISASI CLOUD SUNGGUHAN (Supabase)
   Menggantikan sinkronisasi lama berbasis JSONBin (pihak ketiga, tanpa
   akun). Kalau supabase-config.js belum diisi anon key-nya, seluruh
   fitur di file ini otomatis nonaktif dengan aman (app tetap jalan
   normal, cuma fitur akun yang disembunyikan) — lihat isSupabaseConfigured().
   ================================================================ */

import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase-config.js';
import { state, uiHooks } from './app-core.js';

let supabaseClient = null;
export let currentUser = null;

export function isSupabaseConfigured(){
  return typeof SUPABASE_ANON_KEY === 'string'
    && SUPABASE_ANON_KEY
    && SUPABASE_ANON_KEY !== 'TEMPEL_ANON_KEY_DI_SINI'
    && typeof window.supabase !== 'undefined';
}

if(isSupabaseConfigured()){
  supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
}

// Supabase redirect balik ke app lewat URL hash (#access_token=... kalau sukses,
// atau #error=...&error_code=...&error_description=... kalau link email gagal/
// kedaluwarsa). supabase-js otomatis proses yang sukses; kasus GAGAL tidak
// ditangani otomatis, jadi kita cek manual di sini supaya user lihat pesan jelas
// di dalam app, bukan cuma layar kosong/error browser.
function handleAuthRedirectError(){
  if(!location.hash || !location.hash.includes('error=')) return;
  const params = new URLSearchParams(location.hash.slice(1));
  const errorCode = params.get('error_code');
  const errorDesc = params.get('error_description');
  if(!errorCode) return;

  let friendlyMsg = 'Link konfirmasi email gagal diproses.';
  if(errorCode === 'otp_expired') friendlyMsg = 'Link email sudah kedaluwarsa atau sudah pernah dipakai. Coba daftar/masuk ulang untuk dapat link baru.';
  else if(errorDesc) friendlyMsg = decodeURIComponent(errorDesc.replace(/\+/g, ' '));

  uiHooks.showToast(friendlyMsg);
  // bersihkan hash dari address bar supaya tidak error lagi kalau di-refresh
  history.replaceState(null, '', location.pathname + location.search);
}

async function initAuth(){
  handleAuthRedirectError();
  if(!supabaseClient) return;
  try{
    const { data: { session } } = await supabaseClient.auth.getSession();
    currentUser = session ? session.user : null;
    if(currentUser) await pullCloudData();
    // Kalau user KEBETULAN sudah membuka halaman Pengaturan sebelum pengecekan sesi
    // async ini selesai (mis. langsung klik Pengaturan begitu app dibuka), mereka akan
    // melihat form "belum login" sesaat — tanpa baris ini, tampilan itu TIDAK PERNAH
    // ter-refresh otomatis begitu sesi sebenarnya sudah diketahui, membuat user
    // terjebak melihat status yang salah sampai pindah halaman lalu balik lagi manual.
    if(state.view === 'settings') uiHooks.renderSettings();
  }catch(err){ console.warn('[Auth] Gagal ambil sesi:', err); }

  supabaseClient.auth.onAuthStateChange(async (event, session) => {
    const wasLoggedIn = !!currentUser;
    currentUser = session ? session.user : null;
    if(event === 'SIGNED_IN' && !wasLoggedIn){
      const { error } = await pullCloudData();
      uiHooks.showToast(error ? `Masuk sebagai ${currentUser.email} (gagal muat data cloud)` : `Selamat datang kembali, ${currentUser.email}`);
    }
    if(event === 'SIGNED_OUT'){ uiHooks.showToast('Berhasil keluar dari akun'); }
    if(state.view === 'settings') uiHooks.renderSettings();
  });
}

export async function signUpEmail(email, password){
  if(!supabaseClient) throw new Error('Fitur akun belum dikonfigurasi developer (anon key kosong).');
  const { data, error } = await supabaseClient.auth.signUp({ email, password });
  if(error) throw error;
  return data;
}
export async function signInEmail(email, password){
  if(!supabaseClient) throw new Error('Fitur akun belum dikonfigurasi developer (anon key kosong).');
  const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
  if(error) throw error;
  return data;
}
export async function signOutUser(){
  if(!supabaseClient) return;
  await supabaseClient.auth.signOut();
  currentUser = null;
  if(state.view === 'settings') uiHooks.renderSettings();
}

// Kirim state lokal saat ini (playlist, favorit, riwayat) ke Supabase,
// menimpa data cloud sebelumnya milik user yang sedang login.
/* ---- Retry otomatis khusus untuk kegagalan JARINGAN (bukan error permission/RLS
   dari server, karena retry tidak akan menolong kasus itu — errornya akan sama
   terus). Dipakai untuk pushCloudData/pullCloudData supaya koneksi yang putus-nyambung
   sebentar (mis. WiFi lemah) tidak langsung dianggap gagal permanen. ---- */
function isLikelyNetworkError(err, errorMessage){
  const msg = ((err && err.message) || errorMessage || '').toLowerCase();
  return msg.includes('fetch') || msg.includes('network') || msg.includes('timeout') || msg.includes('failed to fetch') || !navigator.onLine;
}
async function withNetworkRetry(fn, maxRetries=3){
  let lastError = null;
  for(let attempt = 0; attempt <= maxRetries; attempt++){
    try{
      const result = await fn();
      if(!result.error) return result;
      if(!isLikelyNetworkError(null, result.error)) return result; // error non-jaringan, jangan retry (mis. RLS ditolak)
      lastError = result.error;
    }catch(err){
      if(!isLikelyNetworkError(err)) throw err;
      lastError = err.message;
    }
    if(attempt < maxRetries){
      const delayMs = 1000 * Math.pow(2, attempt); // 1s, 2s, 4s
      await new Promise(r => setTimeout(r, delayMs));
    }
  }
  return { error: lastError || 'Gagal setelah beberapa kali percobaan (kemungkinan masalah jaringan).' };
}

export async function pushCloudData(){
  if(!supabaseClient || !currentUser) return { error: 'Belum masuk akun.' };
  return withNetworkRetry(async () => {
    const payload = {
      user_id: currentUser.id,
      playlists: state.playlists,
      liked: state.liked,
      history: state.history,
      updated_at: new Date().toISOString()
    };
    const { error } = await supabaseClient.from('user_data').upsert(payload);
    if(!error){
      localStorage.setItem('soundwave_last_synced', new Date().toISOString());
      localStorage.setItem('soundwave_local_dirty', 'false');
    }
    return { error: error ? error.message : null };
  });
}

// Ambil data cloud milik user yang sedang login, lalu terapkan ke state lokal
// (MENIMPA data lokal — dipakai saat login pertama kali di perangkat ini, atau
// saat user sengaja mau menyamakan data dengan versi cloud). Kalau ada perubahan
// lokal yang belum ter-upload (dirty flag), caller WAJIB konfirmasi ke user dulu
// lewat confirmOverwriteIfDirty() sebelum memanggil fungsi ini — supaya user
// tidak kehilangan data tanpa sadar (skema sync ini "yang terakhir push menang",
// bukan penggabungan otomatis).
export async function pullCloudData(){
  if(!supabaseClient || !currentUser) return { error: 'Belum masuk akun.' };
  return withNetworkRetry(async () => {
    const { data, error } = await supabaseClient
      .from('user_data').select('*').eq('user_id', currentUser.id).maybeSingle();
    if(error) return { error: error.message };
    if(data){
      uiHooks.applyBackupData({ playlists: data.playlists, liked: data.liked, history: data.history });
      uiHooks.render();
      localStorage.setItem('soundwave_last_synced', new Date().toISOString());
      localStorage.setItem('soundwave_local_dirty', 'false');
    }
    return { error: null };
  });
}

export function getLastSyncedAt(){
  return localStorage.getItem('soundwave_last_synced');
}
export function isLocalDataDirty(){
  return localStorage.getItem('soundwave_local_dirty') === 'true';
}
export function markLocalDataDirty(){
  localStorage.setItem('soundwave_local_dirty', 'true');
}

initAuth();
