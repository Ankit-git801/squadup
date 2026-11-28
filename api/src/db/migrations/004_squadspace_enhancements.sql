-- Add emoji reaction storage to channel messages.
ALTER TABLE channel_messages
  ADD COLUMN IF NOT EXISTS reactions jsonb NOT NULL DEFAULT '{}'::jsonb;
