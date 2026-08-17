-- ================================================================
-- SoundWave — Skema database Supabase untuk akun & sinkronisasi cloud
-- Cara pakai: buka dashboard Supabase kamu -> menu "SQL Editor" ->
-- "New query" -> tempel SEMUA isi file ini -> klik "Run".
-- Aman dijalankan berkali-kali (pakai IF NOT EXISTS / DROP POLICY IF EXISTS).
-- ================================================================

-- Tabel penyimpanan data tiap user: 1 baris per user (user_id = primary key,
-- terhubung ke tabel auth.users bawaan Supabase).
create table if not exists public.user_data (
  user_id uuid primary key references auth.users(id) on delete cascade,
  playlists jsonb not null default '[]'::jsonb,
  liked jsonb not null default '[]'::jsonb,
  history jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

-- Row Level Security: WAJIB aktif. Tanpa ini, secara default siapa pun yang
-- tahu anon key bisa baca/tulis SEMUA baris tabel ini (data semua user).
alter table public.user_data enable row level security;

-- Setiap user hanya boleh baca datanya sendiri
drop policy if exists "user_data_select_own" on public.user_data;
create policy "user_data_select_own"
  on public.user_data for select
  using (auth.uid() = user_id);

-- Setiap user hanya boleh membuat baris untuk dirinya sendiri
drop policy if exists "user_data_insert_own" on public.user_data;
create policy "user_data_insert_own"
  on public.user_data for insert
  with check (auth.uid() = user_id);

-- Setiap user hanya boleh update datanya sendiri
drop policy if exists "user_data_update_own" on public.user_data;
create policy "user_data_update_own"
  on public.user_data for update
  using (auth.uid() = user_id);

-- Setiap user hanya boleh hapus datanya sendiri (mis. saat hapus akun)
drop policy if exists "user_data_delete_own" on public.user_data;
create policy "user_data_delete_own"
  on public.user_data for delete
  using (auth.uid() = user_id);

-- Index untuk mempercepat query berdasar waktu update terakhir (opsional,
-- berguna kalau nanti ada fitur "diurutkan berdasar aktivitas terbaru")
create index if not exists user_data_updated_at_idx on public.user_data (updated_at desc);
