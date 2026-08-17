/**
 * Konfigurasi ESLint minimal, khusus untuk menangkap kelas bug yang TERBUKTI
 * lolos dari `node --check` — kurung kurawal/tanda kurung yang salah tempat
 * tapi tetap menghasilkan JS yang "valid sintaksnya" (structurally wrong,
 * syntactically fine). `node --check` cuma memverifikasi parsing berhasil,
 * TIDAK memverifikasi bahwa scope/nesting sesuai maksud penulisnya.
 *
 * ESLint dengan aturan berbasis analisis-scope (no-unused-vars, no-undef,
 * no-inner-declarations, dst) jauh lebih efektif menangkap ini, karena kalau
 * ada fungsi yang "tertelan" ke scope yang salah akibat kurung salah tempat,
 * variabel/fungsi yang tadinya top-level jadi tidak terlihat dari luar —
 * dan itu akan memicu error "no-undef" di tempat lain yang memakainya.
 */
export default [
  {
    files: ['app-*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        window: 'readonly', document: 'readonly', navigator: 'readonly',
        localStorage: 'readonly', fetch: 'readonly', console: 'readonly',
        setTimeout: 'readonly', setInterval: 'readonly', clearTimeout: 'readonly', clearInterval: 'readonly',
        AudioContext: 'readonly', webkitAudioContext: 'readonly', Audio: 'readonly',
        MediaMetadata: 'readonly', AbortController: 'readonly', URL: 'readonly', URLSearchParams: 'readonly',
        caches: 'readonly', location: 'readonly', requestAnimationFrame: 'readonly', cancelAnimationFrame: 'readonly',
        performance: 'readonly', confirm: 'readonly', prompt: 'readonly', alert: 'readonly',
        YT: 'writable', supabase: 'readonly', history: 'readonly', Blob: 'readonly', FileReader: 'readonly'
      }
    },
    rules: {
      // Aturan paling relevan untuk menangkap "kurung salah tempat": kalau
      // sebuah fungsi/variabel yang seharusnya top-level malah ke-nest di
      // scope yang salah akibat kurung tidak seimbang, pemakainya di tempat
      // lain akan memicu no-undef (tidak ditemukan) karena sudah keluar
      // dari scope yang seharusnya.
      'no-undef': 'error',
      'no-unused-vars': ['warn', { args: 'none' }],
      // Menangkap deklarasi function yang nyasar di dalam blok if/for tanpa
      // sengaja (indikasi kurung penutup salah tempat)
      'no-inner-declarations': 'error',
      // Kurung yang tidak seimbang sering menghasilkan kode yang unreachable
      // tanpa disadari (kode setelah return/throw yang seharusnya di luar)
      'no-unreachable': 'error',
      'no-dupe-keys': 'error',
      'no-dupe-args': 'error',
      'no-func-assign': 'error',
      'no-redeclare': 'error',
    }
  },
  {
    // Blok TERPISAH untuk backend (netlify/functions) — lingkungannya Node,
    // bukan browser, jadi globals-nya beda (tidak ada `window`/`document`,
    // ada `process`). Dipisah dari blok app-*.js supaya ESLint tidak salah
    // menganggap `process` sebagai undefined-global di kode backend, atau
    // sebaliknya melewatkan pemakaian `window`/`document` yang nyasar ke backend.
    files: ['netlify/functions/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        process: 'readonly', console: 'readonly', fetch: 'readonly',
        URLSearchParams: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly',
        Buffer: 'readonly', global: 'readonly'
      }
    },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': ['warn', { args: 'none' }],
      'no-inner-declarations': 'error',
      'no-unreachable': 'error',
      'no-dupe-keys': 'error',
      'no-dupe-args': 'error',
      'no-func-assign': 'error',
      'no-redeclare': 'error',
    }
  }
];
