-- Feng Shui sync: one row per person holding their whole calendar.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.
create table if not exists public.calendars (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.calendars enable row level security;

drop policy if exists "own calendar" on public.calendars;
create policy "own calendar" on public.calendars
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update, delete on public.calendars to authenticated;
