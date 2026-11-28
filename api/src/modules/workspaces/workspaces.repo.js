import { db } from '../../db/index.js';

export const DEFAULT_CHANNELS = [
  ['general', 'General team discussions'],
  ['announcements', 'Important team updates'],
  ['development', 'Technical discussions and coding'],
  ['resources', 'Documents, links, and references'],
];

const MESSAGE_SELECT = `
  SELECT m.id, m.channel_id AS "channelId", m.sender_id AS "senderId",
         u.name AS "senderName", u.headline AS "senderHeadline",
         COALESCE(tm.role, 'Member') AS "senderRole",
         m.reply_to_id AS "replyToId",
         CASE WHEN r.id IS NOT NULL THEN json_build_object(
           'id', r.id,
           'senderName', ru.name,
           'body', CASE WHEN r.deleted_at IS NOT NULL THEN '' ELSE r.body END,
           'deletedAt', r.deleted_at
         ) ELSE NULL END AS "replyTo",
         m.body, m.mentions, m.attachments, m.reactions,
         m.edited_at AS "editedAt", m.deleted_at AS "deletedAt", m.created_at AS "createdAt"
  FROM channel_messages m
  JOIN users u ON u.id = m.sender_id
  JOIN channels c ON c.id = m.channel_id
  JOIN workspaces w ON w.id = c.workspace_id
  LEFT JOIN team_members tm ON tm.team_id = w.team_id AND tm.user_id = m.sender_id
  LEFT JOIN channel_messages r ON r.id = m.reply_to_id
  LEFT JOIN users ru ON ru.id = r.sender_id`;

export const workspacesRepo = {
  async createWithDefaults({ teamId, name, description = '', ownerId }, exec = db) {
    const { rows } = await exec.query(
      'INSERT INTO workspaces (team_id, name, description) VALUES ($1, $2, $3) RETURNING id',
      [teamId, name, description],
    );
    const workspaceId = rows[0].id;
    for (const [chName, chDesc] of DEFAULT_CHANNELS) {
      await exec.query(
        'INSERT INTO channels (workspace_id, name, description, is_default, created_by) VALUES ($1, $2, $3, true, $4)',
        [workspaceId, chName, chDesc, ownerId],
      );
    }
    return workspaceId;
  },

  async findByTeamId(teamId, exec = db) {
    const { rows } = await exec.query(
      'SELECT id, team_id AS "teamId", name, description, created_at AS "createdAt" FROM workspaces WHERE team_id = $1',
      [teamId],
    );
    return rows[0] || null;
  },

  async getMembership(workspaceId, userId, exec = db) {
    const { rows } = await exec.query(
      `SELECT w.id AS "workspaceId", w.team_id AS "teamId", w.name AS "workspaceName", w.description AS "workspaceDescription",
              p.id AS "projectId", p.title AS "projectTitle", p.domain, p.owner_id AS "ownerId",
              tm.role, tm.status,
              (tm.status = 'active') AS "isActive",
              (tm.status = 'active' AND (p.owner_id = $2 OR tm.role = 'Owner')) AS "isLeader"
       FROM workspaces w
       JOIN teams t ON t.id = w.team_id
       JOIN projects p ON p.id = t.project_id
       LEFT JOIN team_members tm ON tm.team_id = t.id AND tm.user_id = $2
       WHERE w.id = $1`,
      [workspaceId, userId],
    );
    return rows[0] || null;
  },

  async listIdsForUser(userId, exec = db) {
    const { rows } = await exec.query(
      `SELECT w.id
       FROM workspaces w
       JOIN team_members tm ON tm.team_id = w.team_id
       WHERE tm.user_id = $1 AND tm.status = 'active'`,
      [userId],
    );
    return rows.map((r) => r.id);
  },

  async listForUser(userId, exec = db) {
    const { rows } = await exec.query(
      `SELECT w.id, w.team_id AS "teamId", p.id AS "projectId",
              w.name, w.description, p.title AS "projectTitle", p.domain, p.status AS "projectStatus",
              tm.role,
              (p.owner_id = $1 OR tm.role = 'Owner') AS "isLeader",
              (SELECT count(*)::int FROM team_members x WHERE x.team_id = w.team_id AND x.status = 'active') AS "memberCount",
              (SELECT count(*)::int
               FROM channel_messages m
               JOIN channels c ON c.id = m.channel_id
               LEFT JOIN channel_read_status rs ON rs.channel_id = c.id AND rs.user_id = $1
               WHERE c.workspace_id = w.id
                 AND m.deleted_at IS NULL
                 AND m.sender_id <> $1
                 AND m.created_at > COALESCE(rs.last_read_at, '1970-01-01T00:00:00Z'::timestamptz)) AS "unreadCount"
       FROM workspaces w
       JOIN teams t ON t.id = w.team_id
       JOIN projects p ON p.id = t.project_id
       JOIN team_members tm ON tm.team_id = t.id
       WHERE tm.user_id = $1 AND tm.status = 'active'
       ORDER BY w.created_at DESC, w.name`,
      [userId],
    );
    return rows;
  },

  async updateWorkspace(workspaceId, { name, description }, exec = db) {
    const sets = [];
    const params = [workspaceId];
    if (name !== undefined) {
      params.push(name);
      sets.push(`name = $${params.length}`);
    }
    if (description !== undefined) {
      params.push(description);
      sets.push(`description = $${params.length}`);
    }
    if (sets.length) await exec.query(`UPDATE workspaces SET ${sets.join(', ')} WHERE id = $1`, params);
    const { rows } = await exec.query(
      'SELECT id, team_id AS "teamId", name, description, created_at AS "createdAt" FROM workspaces WHERE id = $1',
      [workspaceId],
    );
    return rows[0] || null;
  },

  async listChannels(workspaceId, userId, exec = db) {
    const { rows } = await exec.query(
      `SELECT c.id, c.workspace_id AS "workspaceId", c.name, c.description,
              c.is_default AS "isDefault", c.created_at AS "createdAt",
              (SELECT count(*)::int
               FROM channel_messages m
               LEFT JOIN channel_read_status rs ON rs.channel_id = c.id AND rs.user_id = $2
               WHERE m.channel_id = c.id
                 AND m.deleted_at IS NULL
                 AND m.sender_id <> $2
                 AND m.created_at > COALESCE(rs.last_read_at, '1970-01-01T00:00:00Z'::timestamptz)) AS "unreadCount"
       FROM channels c
       WHERE c.workspace_id = $1
       ORDER BY c.is_default DESC,
                CASE c.name WHEN 'general' THEN 0 WHEN 'announcements' THEN 1 WHEN 'development' THEN 2 WHEN 'resources' THEN 3 ELSE 4 END,
                c.created_at ASC, c.name ASC`,
      [workspaceId, userId],
    );
    return rows;
  },

  async findChannel(workspaceId, channelId, exec = db) {
    const { rows } = await exec.query(
      'SELECT id, workspace_id AS "workspaceId", name, description, is_default AS "isDefault", created_at AS "createdAt" FROM channels WHERE id = $1 AND workspace_id = $2',
      [channelId, workspaceId],
    );
    return rows[0] || null;
  },

  async createChannel({ workspaceId, name, description = '', createdBy }, exec = db) {
    const { rows } = await exec.query(
      `INSERT INTO channels (workspace_id, name, description, is_default, created_by)
       VALUES ($1, $2, $3, false, $4)
       RETURNING id, workspace_id AS "workspaceId", name, description, is_default AS "isDefault", created_at AS "createdAt"`,
      [workspaceId, name, description, createdBy],
    );
    return { ...rows[0], unreadCount: 0 };
  },

  async updateChannel(workspaceId, channelId, { name, description }, exec = db) {
    const sets = [];
    const params = [channelId, workspaceId];
    if (name !== undefined) {
      params.push(name);
      sets.push(`name = $${params.length}`);
    }
    if (description !== undefined) {
      params.push(description);
      sets.push(`description = $${params.length}`);
    }
    if (sets.length) {
      await exec.query(`UPDATE channels SET ${sets.join(', ')} WHERE id = $1 AND workspace_id = $2`, params);
    }
    return this.findChannel(workspaceId, channelId, exec);
  },

  async deleteChannel(workspaceId, channelId, exec = db) {
    const { rows } = await exec.query('DELETE FROM channels WHERE id = $1 AND workspace_id = $2 RETURNING id', [channelId, workspaceId]);
    return rows.length > 0;
  },

  async listMembers(workspaceId, exec = db) {
    const { rows } = await exec.query(
      `SELECT u.id AS "userId", u.name, u.headline, u.bio, u.experience_level AS "experienceLevel",
              u.github_url AS "githubUrl", u.linkedin_url AS "linkedinUrl",
              tm.role, (p.owner_id = u.id OR tm.role = 'Owner') AS "isLeader", tm.created_at AS "joinedAt",
              COALESCE((
                SELECT json_agg(s.name ORDER BY s.name)
                FROM user_skills us JOIN skills s ON s.id = us.skill_id WHERE us.user_id = u.id
              ), '[]'::json) AS skills
       FROM workspaces w
       JOIN teams t ON t.id = w.team_id
       JOIN projects p ON p.id = t.project_id
       JOIN team_members tm ON tm.team_id = t.id
       JOIN users u ON u.id = tm.user_id
       WHERE w.id = $1 AND tm.status = 'active'
       ORDER BY (p.owner_id = u.id OR tm.role = 'Owner') DESC, tm.created_at ASC, u.name ASC`,
      [workspaceId],
    );
    return rows;
  },

  async activeMemberIds(workspaceId, exec = db) {
    const { rows } = await exec.query(
      `SELECT tm.user_id AS "userId"
       FROM workspaces w
       JOIN team_members tm ON tm.team_id = w.team_id
       WHERE w.id = $1 AND tm.status = 'active'`,
      [workspaceId],
    );
    return new Set(rows.map((r) => r.userId));
  },

  async listMessages(channelId, { q, limit = 60 } = {}, exec = db) {
    const params = [channelId];
    let filter = '';
    if (q) {
      params.push(`%${q}%`);
      filter = `AND m.deleted_at IS NULL AND (m.body ILIKE $${params.length} OR u.name ILIKE $${params.length})`;
    }
    params.push(limit);
    const { rows } = await exec.query(
      `SELECT * FROM (
         ${MESSAGE_SELECT}
         WHERE m.channel_id = $1 ${filter}
         ORDER BY m.created_at DESC
         LIMIT $${params.length}
       ) sub ORDER BY sub."createdAt" ASC`,
      params,
    );
    return rows;
  },

  async findMessage(messageId, channelId, exec = db) {
    const { rows } = await exec.query(`${MESSAGE_SELECT} WHERE m.id = $1 AND m.channel_id = $2`, [messageId, channelId]);
    return rows[0] || null;
  },

  async createMessage({ channelId, senderId, replyToId = null, body, mentions = [], attachments = [] }, exec = db) {
    const { rows } = await exec.query(
      `INSERT INTO channel_messages (channel_id, sender_id, reply_to_id, body, mentions, attachments)
       VALUES ($1, $2, $3, $4, $5::uuid[], $6::jsonb)
       RETURNING id`,
      [channelId, senderId, replyToId, body, mentions, JSON.stringify(attachments)],
    );
    return this.findMessage(rows[0].id, channelId, exec);
  },

  async updateMessage(messageId, channelId, body, exec = db) {
    await exec.query('UPDATE channel_messages SET body = $3, edited_at = now() WHERE id = $1 AND channel_id = $2', [messageId, channelId, body]);
    return this.findMessage(messageId, channelId, exec);
  },

  async softDeleteMessage(messageId, channelId, exec = db) {
    const { rows } = await exec.query(
      `UPDATE channel_messages
       SET deleted_at = now(), body = '', mentions = '{}'::uuid[], attachments = '[]'::jsonb, reactions = '{}'::jsonb
       WHERE id = $1 AND channel_id = $2
       RETURNING id, channel_id AS "channelId", deleted_at AS "deletedAt"`,
      [messageId, channelId],
    );
    return rows[0] || null;
  },

  async setReactions(messageId, channelId, reactions, exec = db) {
    await exec.query('UPDATE channel_messages SET reactions = $3::jsonb WHERE id = $1 AND channel_id = $2', [
      messageId,
      channelId,
      JSON.stringify(reactions),
    ]);
  },

  async markChannelRead(channelId, userId, exec = db) {
    await exec.query(
      `INSERT INTO channel_read_status (channel_id, user_id, last_read_at)
       VALUES ($1, $2, now())
       ON CONFLICT (channel_id, user_id) DO UPDATE SET last_read_at = now()`,
      [channelId, userId],
    );
  },

  async deleteReadStatusForWorkspace(workspaceId, userId, exec = db) {
    await exec.query(
      `DELETE FROM channel_read_status
       WHERE user_id = $2 AND channel_id IN (SELECT id FROM channels WHERE workspace_id = $1)`,
      [workspaceId, userId],
    );
  },
};
