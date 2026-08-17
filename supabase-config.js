/* ================================================================
   Konfigurasi Supabase — SATU-SATUNYA file yang perlu kamu edit untuk
   menyalakan fitur akun & sinkronisasi cloud sungguhan.

   Cara isi:
   1. Buka dashboard project Supabase kamu
   2. Menu "Project Settings" (ikon gerigi) -> "API"
   3. Copy "Project URL" -> tempel di SUPABASE_URL di bawah
   4. Copy key yang berlabel "anon" / "public" (BUKAN "service_role")
      -> tempel di SUPABASE_ANON_KEY di bawah

   anon key AMAN ditaruh di kode frontend/client — memang didesain untuk
   itu. Keamanan datanya dijaga lewat Row Level Security (lihat file
   supabase-schema.sql), bukan lewat merahasiakan key ini.
   ================================================================ */

const SUPABASE_URL = 'https://furoitfbyyxfnjrygteh.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ1cm9pdGZieXl4Zm5qcnlndGVoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYyNjQ1NzgsImV4cCI6MjEwMTg0MDU3OH0.H2RiN9MCKaRQYVNePQTLecaxTdcTRQ41r-Q5IX72tSQ';

export { SUPABASE_URL, SUPABASE_ANON_KEY };
