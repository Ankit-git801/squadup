import { transaction } from '../../db/index.js';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../../lib/errors.js';
import { usersRepo, skillsRepo } from '../users/users.repo.js';
import { projectsRepo } from '../projects/projects.repo.js';
import { createProjectWithTeam } from '../projects/projects.service.js';
import { teamsRepo } from '../teams/teams.repo.js';
import { messagesRepo } from '../messages/messages.repo.js';
import { notificationsRepo } from '../notifications/notifications.repo.js';
import { deliverPush } from '../notifications/push.js';
import { grantWorkspaceAccess } from '../../realtime/socket.js';
import { agentRepo } from './agent.repo.js';
import { runConcierge } from './workflow.js';
import { draftIntro } from './tools/draftIntro.js';

/** Everyone the proposal offered for a role (the pick and its alternates), by user id. */
function offeredFor(proposal, roleName) {
  const role = proposal.result.roles.find((r) => r.role === roleName);
  if (!role) return null;
  return new Map([role.pick, ...role.alternates].filter(Boolean).map((m) => [m.user.id, m]));
}

const defaultTitle = (domain) => (domain === 'general'
  ? 'Hackathon team'
  : `${domain.charAt(0).toUpperCase()}${domain.slice(1)} hackathon team`);

async function ownedProject(userId, projectId) {
  if (!projectId) return null;
  const project = await projectsRepo.findById(projectId);
  if (!project) throw notFound('Project');
  if (project.owner.id !== userId) throw forbidden('You can only build a team for your own project');
  return project;
}

export const agentService = {
  /** Run the workflow and store its output as a pending proposal. Sends nothing. */
  async run(userId, { goal, projectId }) {
    const [requester, catalogue, project] = await Promise.all([
      usersRepo.findById(userId),
      skillsRepo.all(),
      ownedProject(userId, projectId),
    ]);
    if (!requester) throw unauthorized('This account no longer exists, sign in again');
    // People already on (or invited to) the team are not suggested again.
    const existing = project ? (await teamsRepo.members(project.teamId)).map((m) => m.userId) : [];
    const result = await runConcierge({
      goal,
      requester,
      catalogue,
      excludeIds: [...new Set([userId, ...existing])],
      projectRoles: project ? project.roles.filter((r) => !r.filled) : [],
    });
    return agentRepo.create({ userId, projectId, goal, result });
  },

  async get(userId, id) {
    const proposal = await agentRepo.findForUser(id, userId);
    if (!proposal) throw notFound('Proposal');
    return proposal;
  },

  list: (userId) => agentRepo.listForUser(userId),

  async reject(userId, id) {
    const proposal = await agentRepo.decide(id, userId, 'rejected');
    if (!proposal) throw conflict('This proposal was already decided or does not exist');
    return proposal;
  },

  /**
   * The approval gate: the only code path that turns the agent's output into real actions.
   * `picks` is what the user finally chose: [{ role, userId, message }], possibly with edited
   * messages and swapped people. Each person must be one the proposal actually offered for that
   * role, so this endpoint cannot be used to message arbitrary users.
   */
  async approve(userId, id, { picks, projectTitle }) {
    const { summary, notifications, createdWorkspaceId } = await transaction(async (tx) => {
      const proposal = await agentRepo.decide(id, userId, 'approved', tx);
      if (!proposal) throw conflict('This proposal was already decided or does not exist');

      const seenPeople = new Set();
      const seenRoles = new Set();
      for (const pick of picks) {
        const offered = offeredFor(proposal, pick.role);
        if (!offered?.has(pick.userId)) throw badRequest(`"${pick.role}" pick is not one of the suggested people`);
        if (seenPeople.has(pick.userId)) throw badRequest('The same person is picked for two roles');
        if (seenRoles.has(pick.role)) throw badRequest(`Pick one person for "${pick.role}"`);
        seenPeople.add(pick.userId);
        seenRoles.add(pick.role);
      }

      const requester = await usersRepo.findById(userId, tx);
      const { requirement } = proposal.result;

      // Attach to the user's project, or create one from the goal if they started from scratch.
      let projectId = proposal.projectId;
      let teamId;
      let newWorkspaceId = null;
      if (projectId) {
        const project = await projectsRepo.lockById(projectId, tx);
        if (!project || project.ownerId !== userId) throw forbidden('You no longer own this project');
        if (project.status === 'closed') throw conflict('This project is closed');
        teamId = (await teamsRepo.findByProject(projectId, tx)).id;
      } else {
        ({ projectId, teamId, workspaceId: newWorkspaceId } = await createProjectWithTeam(tx, {
          ownerId: userId,
          title: projectTitle || defaultTitle(requirement.domain),
          domain: requirement.domain,
          description: proposal.goal,
          teamSize: Math.max(2, Math.min(10, requirement.roles.length + 1)),
          roles: requirement.roles,
        }));
        await agentRepo.setProject(id, projectId, tx);
      }
      const title = (await projectsRepo.lockById(projectId, tx)).title;

      const created = [];
      for (const pick of picks) {
        const member = await teamsRepo.member(teamId, pick.userId, tx);
        if (member?.status === 'active') continue; // already on the team: nothing to send
        await teamsRepo.upsertMember({ teamId, userId: pick.userId, role: pick.role, status: 'invited' }, tx);
        await messagesRepo.create({ fromId: userId, toId: pick.userId, body: pick.message, aiDrafted: true, proposalId: id }, tx);
        created.push(await notificationsRepo.create({
          userId: pick.userId,
          type: 'team_invite',
          title: `${requester.name} invited you to a team`,
          body: `${title}: join as ${pick.role}`,
          data: { projectId, teamId },
        }, tx));
      }
      return {
        summary: { proposalId: id, projectId, teamId, invitesSent: created.length },
        notifications: created,
        createdWorkspaceId: newWorkspaceId,
      };
    });
    if (createdWorkspaceId) await grantWorkspaceAccess(userId, createdWorkspaceId);
    // Push only after the transaction has committed, so nobody is notified about a rolled-back invite.
    await deliverPush(notifications);
    return summary;
  },

  /** Rewrite one draft in another tone. Returns text only; still nothing is sent. */
  async redraft(userId, id, { role, userId: recipientId, tone }) {
    const proposal = await this.get(userId, id);
    if (proposal.status !== 'pending') throw conflict('This proposal was already decided');
    const match = offeredFor(proposal, role)?.get(recipientId);
    if (!match) throw badRequest('That person is not part of this proposal');
    const requester = await usersRepo.findById(userId);
    const { drafts } = await draftIntro({
      requester,
      goal: proposal.goal,
      domain: proposal.result.requirement.domain,
      tone,
      recipients: [{ userId: recipientId, name: match.user.name, role, matchedSkills: match.matchedSkills }],
    });
    return { message: drafts.get(recipientId) };
  },

  /**
   * "What if" sliders: re-rank a role's offered people under different weights.
   * Pure arithmetic on the stored breakdowns, so it is instant and costs nothing.
   */
  rescore(proposal, weights) {
    const total = weights.skill + weights.availability + weights.interest + weights.experience;
    if (total <= 0) throw badRequest('At least one weight must be above zero');
    const w = Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, v / total]));
    return proposal.result.roles.map((r) => ({
      role: r.role,
      ranking: [r.pick, ...r.alternates].filter(Boolean).map((m) => ({
        userId: m.user.id,
        name: m.user.name,
        score: Math.round((w.skill * m.breakdown.skill + w.availability * m.breakdown.availability
          + w.interest * m.breakdown.interest + w.experience * m.breakdown.experience) * 100) / 100,
      })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)),
    }));
  },
};

