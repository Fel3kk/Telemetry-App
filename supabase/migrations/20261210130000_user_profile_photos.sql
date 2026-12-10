insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'profile-photos',
  'profile-photos',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.user_profile_photos (
  user_id uuid not null references auth.users(id) on delete cascade,
  profile_type text not null check (profile_type in ('driver', 'team')),
  profile_key text not null,
  object_path text not null unique,
  updated_at timestamptz not null default now(),
  primary key (user_id, profile_type, profile_key)
);

alter table public.user_profile_photos enable row level security;

drop policy if exists "users manage their profile photos" on public.user_profile_photos;
create policy "users manage their profile photos"
  on public.user_profile_photos
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "users read their profile photo objects" on storage.objects;
create policy "users read their profile photo objects"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'profile-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "users upload their profile photo objects" on storage.objects;
create policy "users upload their profile photo objects"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'profile-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "users update their profile photo objects" on storage.objects;
create policy "users update their profile photo objects"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'profile-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'profile-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "users delete their profile photo objects" on storage.objects;
create policy "users delete their profile photo objects"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'profile-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
