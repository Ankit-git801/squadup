-- SquadSpace: multi-project, multi-team Discord-style collaboration workspaces.
-- Non-destructive migration: preserves all existing tables and backfills workspaces + default channels
-- for any teams that already exist.

CREATE TABLE workspaces (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id     uuid NOT NULL UNIQUE REFERENCES teams(id) ON DELETE CASCADE,
  name        text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE channels (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL,
  description  text NOT NULL DEFAULT '',
  is_default   boolean NOT NULL DEFAULT false,
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, name)
);
CREATE INDEX idx_channels_workspace ON channels(workspace_id, created_at);

CREATE TABLE channel_messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id  uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  sender_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reply_to_id uuid REFERENCES channel_messages(id) ON DELETE SET NULL,
  body        text NOT NULL,
  mentions    uuid[] NOT NULL DEFAULT '{}',
  attachments jsonb NOT NULL DEFAULT '[]',
  edited_at   timestamptz,
  deleted_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_channel_messages_channel ON channel_messages(channel_id, created_at DESC);

CREATE TABLE channel_read_status (
  channel_id   uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, user_id)
);
CREATE INDEX idx_channel_read_status_user ON channel_read_status(user_id);

-- Backfill one workspace and four default channels for every pre-existing team.
INSERT INTO workspaces (team_id, name, description)
SELECT t.id, p.title, p.description
FROM teams t
JOIN projects p ON p.id = t.project_id
ON CONFLICT (team_id) DO NOTHING;

INSERT INTO channels (workspace_id, name, description, is_default, created_by)
SELECT w.id, d.name, d.description, true, p.owner_id
FROM workspaces w
JOIN teams t ON t.id = w.team_id
JOIN projects p ON p.id = t.project_id
CROSS JOIN (
  VALUES
    ('general', 'General team discussions'),
    ('announcements', 'Important team updates'),
    ('development', 'Technical discussions and coding'),
    ('resources', 'Documents, links, and references')
) AS d(name, description)
ON CONFLICT (workspace_id, name) DO NOTHING;
