update storage.buckets
set file_size_limit = 41943040
where id = 'telemetry-channel-archives';
