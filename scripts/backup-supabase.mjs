#!/usr/bin/env node
/* ================================================================
   BACKUP SUPABASE (PRIORITAS 7) — mengekspor seluruh isi tabel
   `user_data` (playlist, liked, history semua user) jadi 1 file JSON
   lokal, buat cadangan manual/terjadwal DI LUAR mekanisme Point-in-Time
   Recovery bawaan Supabase.

   KENAPA TETAP PERLU INI PADAHAL SUPABASE SUDAH PUNYA BACKUP OTOMATIS:
   Point-in-Time Recovery (PITR) Supabase itu backup di TINGKAT DATABASE
   (untuk disaster recovery kalau database-nya sendiri rusak/korup) —
   tapi TIDAK melindungi dari kesalahan APLIKASI (mis. bug yang tidak
   sengaja menghapus/menimpa data user lewat query yang salah). Untuk
   itu, backup LOGIS terpisah seperti ini (snapshot JSON yang bisa
   diperiksa/dipulihkan manual per-user) tetap penting sebagai lapisan
   kedua. PITR sendiri levelnya tergantung TIER Supabase Anda (Free tier
   TIDAK termasuk PITR sama sekali — cuma backup harian dengan retensi
   pendek. Cek dashboard Supabase Anda > Settings > Database > Backups
   untuk tahu persis apa yang sudah didapat dari tier Anda saat ini).

   CARA PAKAI:
     SUPABASE_URL=https://xxxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=xxx node scripts/backup-supabase.mjs

   PENTING: pakai SERVICE ROLE KEY (bukan anon key) — key ini BYPASS
   Row Level Security sepenuhnya, jadi WAJIB dijaga serahasia mungkin
   (JANGAN PERNAH taruh di frontend/browser, JANGAN commit ke git).
   Ambil dari dashboard Supabase > Settings > API > service_role key.

   REKOMENDASI PRODUKSI: jadwalkan script ini lewat GitHub Actions
   scheduled workflow (cron) atau layanan cron eksternal, simpan hasil
   backup ke storage terenkripsi (S3/Backblaze), BUKAN cuma di laptop
   developer. Contoh workflow ada di komentar bawah file ini.
   ================================================================ */

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if(!SUPABASE_URL || !SERVICE_ROLE_KEY){
  console.error('ERROR: SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY wajib diisi lewat environment variable.');
  console.error('Contoh: SUPABASE_URL=https://xxxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=xxx node scripts/backup-supabase.mjs');
  process.exit(1);
}

async function fetchAllRows(){
  // Pagination manual (PostgREST range header) — WAJIB untuk tabel yang bisa
  // tumbuh besar (banyak user). Tanpa ini, kalau user sudah ribuan, 1 query
  // tunggal bisa kena limit response size PostgREST atau timeout.
  const PAGE_SIZE = 500;
  let allRows = [];
  let offset = 0;
  while(true){
    const res = await fetch(`${SUPABASE_URL}/rest/v1/user_data?select=*`, {
      headers: {
        apikey: SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
        Range: `${offset}-${offset + PAGE_SIZE - 1}`
      }
    });
    if(!res.ok){
      throw new Error(`Supabase REST API error: HTTP ${res.status} — ${await res.text()}`);
    }
    const rows = await res.json();
    allRows = allRows.concat(rows);
    console.log(`  ... diambil ${allRows.length} baris sejauh ini`);
    if(rows.length < PAGE_SIZE) break; // halaman terakhir
    offset += PAGE_SIZE;
  }
  return allRows;
}

async function main(){
  console.log('Memulai backup tabel user_data...');
  const rows = await fetchAllRows();

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `backup-user_data-${timestamp}.json`;
  const fs = await import('fs');
  fs.writeFileSync(filename, JSON.stringify({ exportedAt: new Date().toISOString(), rowCount: rows.length, rows }, null, 2));

  console.log(`\n✓ Backup selesai: ${rows.length} baris disimpan ke ${filename}`);
  console.log('  Ingat: file ini berisi data SEMUA user (termasuk playlist/riwayat pribadi mereka).');
  console.log('  Simpan di tempat yang aman & terenkripsi, JANGAN commit ke git, JANGAN taruh di folder publik.');
}

main().catch(err => { console.error('Backup GAGAL:', err.message); process.exit(1); });

/* ================================================================
   CONTOH GitHub Actions scheduled workflow untuk backup otomatis harian
   (salin ke .github/workflows/backup-supabase.yml kalau mau dipakai —
   TIDAK diaktifkan otomatis di sini supaya tidak jalan tanpa Anda setup
   SUPABASE_SERVICE_ROLE_KEY sebagai GitHub Secret terlebih dulu):

   name: Backup Supabase Harian
   on:
     schedule:
       - cron: '0 18 * * *'  # tiap hari jam 18:00 UTC (01:00 WIB)
     workflow_dispatch: {}
   jobs:
     backup:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v4
         - uses: actions/setup-node@v4
           with: { node-version: '20' }
         - run: node scripts/backup-supabase.mjs
           env:
             SUPABASE_URL: ${{ secrets.SUPABASE_URL }}
             SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}
         - uses: actions/upload-artifact@v4
           with:
             name: supabase-backup
             path: backup-user_data-*.json
             retention-days: 30
   ================================================================ */
