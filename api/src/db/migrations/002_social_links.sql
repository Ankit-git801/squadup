-- Add optional GitHub and LinkedIn profile URLs to users.
-- Defaults to '' so existing rows remain fully compatible with zero backfill downtime.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS github_url text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS linkedin_url text NOT NULL DEFAULT '';
