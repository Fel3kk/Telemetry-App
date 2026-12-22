alter table public.telemetry_channel_archives
  add column if not exists player_object_path text;

create unique index if not exists telemetry_channel_archives_player_object_path_key
  on public.telemetry_channel_archives (player_object_path)
  where player_object_path is not null;
