-- Add a server-side session version for immediate admin logout/revocation.
-- Additive only: existing admin accounts and data are preserved.
ALTER TABLE admins
  ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
