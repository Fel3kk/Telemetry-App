insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'telemetry-channel-archives',
  'telemetry-channel-archives',
  false,
  26214400,
  array['application/octet-stream']::text[]
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.telemetry_channel_archives (
  session_id uuid primary key references public.telemetry_sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  session_uid text not null,
  object_path text not null unique,
  created_at timestamptz not null default now()
);

alter table public.telemetry_channel_archives enable row level security;

drop policy if exists "users manage their telemetry channel archives"
  on public.telemetry_channel_archives;
create policy "users manage their telemetry channel archives"
  on public.telemetry_channel_archives
  for all
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1
      from public.telemetry_sessions
      where id = session_id
        and user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.telemetry_sessions
      where id = session_id
        and user_id = auth.uid()
    )
  );

drop policy if exists "users read their telemetry channel archive objects" on storage.objects;
create policy "users read their telemetry channel archive objects"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'telemetry-channel-archives'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "users upload their telemetry channel archive objects" on storage.objects;
create policy "users upload their telemetry channel archive objects"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'telemetry-channel-archives'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "users update their telemetry channel archive objects" on storage.objects;
create policy "users update their telemetry channel archive objects"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'telemetry-channel-archives'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'telemetry-channel-archives'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "users delete their telemetry channel archive objects" on storage.objects;
create policy "users delete their telemetry channel archive objects"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'telemetry-channel-archives'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
