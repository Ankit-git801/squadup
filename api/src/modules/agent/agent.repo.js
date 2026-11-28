import { db } from '../../db/index.js';

const COLUMNS = 'id, user_id AS "userId", project_id AS "projectId", goal, result, status, created_at AS "createdAt", decided_at AS "decidedAt"';

export const agentRepo = {
  async create({ userId, projectId, goal, result }, exec = db) {
    const { rows } = await exec.query(
      `INSERT INTO agent_proposals (user_id, project_id, goal, result) VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
      [userId, projectId || null, goal, JSON.stringify(result)],
    );
    return rows[0];
  },

  async findForUser(id, userId, exec = db) {
    const { rows } = await exec.query(`SELECT ${COLUMNS} FROM agent_proposals WHERE id = $1 AND user_id = $2`, [id, userId]);
    return rows[0] || null;
  },

  async listForUser(userId, exec = db) {
    const { rows } = await exec.query(
      `SELECT id, goal, status, project_id AS "projectId", created_at AS "createdAt"
       FROM agent_proposals WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [userId],
    );
    return rows;
  },

  /**
   * Move pending -> approved/rejected exactly once. The WHERE clause is the lock: a second
   * approve (double tap, retry, two devices) updates zero rows and is rejected by the caller.
   */
  async decide(id, userId, status, exec = db) {
    const { rows } = await exec.query(
      `UPDATE agent_proposals SET status = $3, decided_at = now()
       WHERE id = $1 AND user_id = $2 AND status = 'pending' RETURNING ${COLUMNS}`,
      [id, userId, status],
    );
    return rows[0] || null;
  },

  async setProject(id, projectId, exec = db) {
    await exec.query('UPDATE agent_proposals SET project_id = $2 WHERE id = $1', [id, projectId]);
  },
};
