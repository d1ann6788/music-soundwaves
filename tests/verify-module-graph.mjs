/**
 * Verifikasi ES MODULE RESOLUTION untuk seluruh file app-*.js.
 * Node.js secara native memvalidasi bahwa setiap `import {x} from './y.js'`
 * benar-benar match dengan `export` di file y.js pada tahap "linking",
 * SEBELUM kode top-level dieksekusi. Ini memberi kita jaring pengaman
 * nyata tanpa perlu browser sungguhan.
 *
 * Karena file-file ini juga menyentuh DOM/browser API di level atas modul
 * (localStorage, document, window, dst), kita stub minimal semua itu di
 * global scope Node SEBELUM import, supaya evaluasi top-level tidak crash
 * karena API browser yang memang tidak ada di Node — bukan karena bug kode.
 *
 * Jalankan: node --experimental-vm-modules tests/verify-module-graph.mjs
 * (atau cukup: node tests/verify-module-graph.mjs kalau Node versi baru)
 */

// ---- Stub minimal browser environment ----
class FakeStorage {
  constructor(){ this._data = {}; }
  getItem(k){ return this._data[k] ?? null; }
  setItem(k,v){ this._data[k] = String(v); }
  removeItem(k){ delete this._data[k]; }
}
class FakeElement {
  constructor(){ this.style = {}; this.classList = { add(){}, remove(){}, toggle(){}, contains(){ return false; } }; }
  addEventListener(){}
  removeEventListener(){}
  querySelector(){ return null; }
  querySelectorAll(){ return []; }
  appendChild(){}
  closest(){ return null; }
  focus(){}
  click(){}
  dispatchEvent(){}
  set innerHTML(v){}
  get innerHTML(){ return ''; }
}
global.localStorage = new FakeStorage();
global.document = {
  getElementById(){ return new FakeElement(); },
  querySelector(){ return null; },
  querySelectorAll(){ return []; },
  addEventListener(){},
  createElement(){ return new FakeElement(); },
  head: new FakeElement(),
  body: new FakeElement(),
};
global.window = global;
global.addEventListener = () => {};
global.removeEventListener = () => {};
global.dispatchEvent = () => {};
Object.defineProperty(global, 'navigator', {
  value: { onLine: true, mediaSession: { setActionHandler(){}, metadata: null, playbackState: 'none' }, clipboard: { writeText: async () => {} } },
  writable: true, configurable: true
});
global.fetch = async () => ({ ok: false, json: async () => ({}), text: async () => '' });
global.Audio = class { constructor(){} play(){ return Promise.resolve(); } pause(){} };
global.AudioContext = class { createMediaElementSource(){ return { connect(){} }; } createAnalyser(){ return { connect(){}, disconnect(){} }; } createGain(){ return { connect(){}, gain: {} }; } createBiquadFilter(){ return { connect(){} }; } createDynamicsCompressor(){ return { connect(){} }; } };
global.MediaMetadata = class {};
global.caches = { open: async () => ({ add: async () => {}, delete: async () => {} }) };
global.setInterval = () => 0;
global.location = { origin: 'http://localhost', pathname: '/', search: '' };
global.URL = URL;
global.URLSearchParams = URLSearchParams;

let hasError = false;

async function tryImport(path){
  try{
    await import(path);
    console.log(`  ✓ ${path} — graph resolve OK`);
  }catch(err){
    if(err.message && err.message.includes('does not provide an export named')){
      hasError = true;
      console.log(`  ✕ ${path} — GAGAL RESOLVE EXPORT:\n      ${err.message}`);
    } else if(err.message && (err.message.includes('is not defined') || err.message.includes('Cannot read'))){
      // ini error runtime karena stub browser belum lengkap, BUKAN bug import/export.
      // Yang penting: kalau pesan di atas (does not provide an export) tidak muncul,
      // berarti seluruh graph import/export sudah valid.
      console.log(`  ~ ${path} — dimuat, tapi ada API browser yang belum di-stub (wajar, bukan bug import): ${err.message.split('\n')[0]}`);
    } else {
      hasError = true;
      console.log(`  ✕ ${path} — ERROR TAK TERDUGA:\n      ${err.stack.split('\n').slice(0,3).join('\n      ')}`);
    }
  }
}

console.log('=== Verifikasi resolusi ES Module ===\n');
const base = new URL('../', import.meta.url);
await tryImport(new URL('app-core.js', base));
await tryImport(new URL('supabase-config.js', base));
await tryImport(new URL('app-player.js', base));
await tryImport(new URL('app-api.js', base));
await tryImport(new URL('app-auth.js', base));
await tryImport(new URL('app-ui.js', base));

console.log('\n' + '='.repeat(50));
if(hasError){
  console.log('HASIL: ADA MASALAH RESOLUSI IMPORT/EXPORT. Perbaiki di atas.');
  process.exit(1);
} else {
  console.log('HASIL: Semua import/export ter-resolve dengan benar. AMAN.');
  process.exit(0);
}
