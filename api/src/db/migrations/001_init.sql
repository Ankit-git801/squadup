-- SquadUp schema. Plain PostgreSQL; runs unchanged on hosted Postgres and on the embedded dev database.

CREATE TABLE users (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name             text NOT NULL,
  email            text NOT NULL UNIQUE,
  password_hash    text NOT NULL,
  bio              text NOT NULL DEFAULT '',
  headline         text NOT NULL DEFAULT '',
  interests        text[] NOT NULL DEFAULT '{}',
  experience_level int  NOT NULL DEFAULT 1 CHECK (experience_level BETWEEN 1 AND 5),
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE skills (
  id       serial PRIMARY KEY,
  name     text NOT NULL UNIQUE,
  category text NOT NULL
);

CREATE TABLE user_skills (
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  skill_id int  NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  level    int  NOT NULL DEFAULT 3 CHECK (level BETWEEN 1 AND 5),
  PRIMARY KEY (user_id, skill_id)
);
CREATE INDEX idx_user_skills_skill ON user_skills(skill_id);

-- One row per free slot. day: 0 = Monday .. 6 = Sunday. slot: 0 morning, 1 afternoon, 2 evening.
CREATE TABLE availability (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day     int  NOT NULL CHECK (day BETWEEN 0 AND 6),
  slot    int  NOT NULL CHECK (slot BETWEEN 0 AND 2),
  PRIMARY KEY (user_id, day, slot)
);
CREATE INDEX idx_availability_day_slot ON availability(day, slot);

CREATE TABLE projects (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       text NOT NULL,
  domain      text NOT NULL,
  description text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'full', 'closed')),
  team_size   int  NOT NULL DEFAULT 4 CHECK (team_size BETWEEN 2 AND 10),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_projects_domain_status ON projects(domain, status);
CREATE INDEX idx_projects_created ON projects(created_at DESC);

CREATE TABLE project_roles (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  role       text NOT NULL,
  skills     text[] NOT NULL DEFAULT '{}',
  filled     boolean NOT NULL DEFAULT false
);
CREATE INDEX idx_project_roles_project ON project_roles(project_id);
CREATE INDEX idx_project_roles_skills ON project_roles USING gin(skills);

CREATE TABLE teams (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  join_code  text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- status: active (member), invited (owner asked them), requested (they asked owner), declined.
CREATE TABLE team_members (
  team_id    uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL DEFAULT 'Member',
  status     text NOT NULL CHECK (status IN ('active', 'invited', 'requested', 'declined')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, user_id)
);
CREATE INDEX idx_team_members_user ON team_members(user_id);

-- The agent only ever writes here. Nothing is sent until status moves pending -> approved.
CREATE TABLE agent_proposals (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id uuid REFERENCES projects(id) ON DELETE SET NULL,
  goal       text NOT NULL,
  result     jsonb NOT NULL,
  status     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);
CREATE INDEX idx_agent_proposals_user ON agent_proposals(user_id, created_at DESC);

CREATE TABLE messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id uuid REFERENCES agent_proposals(id) ON DELETE SET NULL,
  from_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body        text NOT NULL,
  ai_drafted  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_messages_to ON messages(to_id, created_at DESC);
CREATE INDEX idx_messages_from ON messages(from_id, created_at DESC);

-- In-app notifications. Also the fallback when remote push is unavailable: the app polls this table.
CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       text NOT NULL,
  title      text NOT NULL,
  body       text NOT NULL,
  data       jsonb NOT NULL DEFAULT '{}',
  read       boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_notifications_user ON notifications(user_id, created_at DESC);

CREATE TABLE device_tokens (
  token      text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_device_tokens_user ON device_tokens(user_id);
