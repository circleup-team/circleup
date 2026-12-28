-- Raise default global R-MED-2 file size limit from 10 MB to 100 MB for video uploads.
UPDATE rules
SET max_file_size_mb = 100,
    updated_at       = NOW()
WHERE scope = 'GLOBAL'
  AND scope_id = 'GLOBAL'
  AND max_file_size_mb = 10;
