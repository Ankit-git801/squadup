import { randomInt } from 'node:crypto';
import { transaction } from '../../db/index.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { emitToWorkspace, grantWorkspaceAccess, revokeWorkspaceAccess } from '../../realtime/socket.js';
import { projectsRepo } from '../projects/projects.repo.js';
import { usersRepo } from '../users/users.repo.js';
import { notificationsRepo } from '../notifications/notifications.repo.js';
import { deliverPush } from '../notifications/push.js';
import { workspacesRepo } from '../workspaces/workspaces.repo.js';
import { teamsRepo } from './teams.repo.js';

// No 0/O or 1/I so a code read aloud or typed by hand is unambiguous.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateJoinCode(length = 8) {
  let code = '';
  for (let i = 0; i < length; i += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

/**
 * Make a user an active member. Must run inside a transaction that holds the project row lock,
 * which is what makes the capacity check safe under concurrent joins.
 */
async function activate(tx, { project, teamId, userId, role }) {
  if (project.status === 'closed') throw conflict('This project is closed');
  const count = await teamsRepo.activeCount(teamId, tx);
  if (count >= project.teamSize) throw conflict('This team is already full');
  await teamsRepo.upsertMember({ teamId, userId, role, status: 'active' }, tx);
  await projectsRepo.markRoleFilled(project.id, role, tx);
  if (count + 1 >= project.teamSize) await projectsRepo.setStatus(project.id, 'full', tx);
}

async function loadLocked(tx, teamId) {
  const team = await teamsRepo.findById(teamId, tx);
  if (!team) throw notFound('Team');
  const project = await projectsRepo.lockById(team.projectId, tx);
  return { team, project };
}

export const teamsService = {
  listMine: (userId) => teamsRepo.forUser(userId),

  /** QR / code join: instant membership, as long as there is an open slot. */
  async joinByCode(userId, rawCode) {
    const code = rawCode.trim().toUpperCase();
    const { result, notifications, workspaceId } = await transaction(async (tx) => {
      const team = await teamsRepo.findByJoinCode(code, tx);
      if (!team) throw notFound('Team for this code');
      const project = await projectsRepo.lockById(team.projectId, tx);
      const workspace = await workspacesRepo.findByTeamId(team.id, tx);
      const existing = await teamsRepo.member(team.id, userId, tx);
      if (existing?.status === 'active') {
        return { result: { teamId: team.id, projectId: project.id, workspaceId: workspace?.id || null, alreadyMember: true }, notifications: [], workspaceId: null };
      }
      await activate(tx, { project, teamId: team.id, userId, role: existing?.role || 'Member' });
      const joiner = await usersRepo.findById(userId, tx);
      const note = await notificationsRepo.create({
        userId: project.ownerId,
        type: 'member_joined',
        title: 'New teammate',
        body: `${joiner.name} joined ${project.title} with the team code`,
        data: { projectId: project.id, teamId: team.id },
      }, tx);
      return {
        result: { teamId: team.id, projectId: project.id, workspaceId: workspace?.id || null, alreadyMember: false },
        notifications: [note],
        workspaceId: workspace?.id || null,
      };
    });
    if (workspaceId) {
      await grantWorkspaceAccess(userId, workspaceId);
      emitToWorkspace(workspaceId, 'workspace:member_joined', { workspaceId, userId });
    }
    await deliverPush(notifications);
    return result;
  },

  async requestToJoin(userId, projectId, role) {
    const notifications = await transaction(async (tx) => {
      const project = await projectsRepo.lockById(projectId, tx);
      if (!project) throw notFound('Project');
      if (project.status !== 'open') throw conflict('This project is not accepting requests');
      if (project.ownerId === userId) throw conflict('You own this project');
      if (role) {
        // The role is shown on the team page, so it must be one the project actually lists.
        const open = await projectsRepo.openRoleNames(projectId, tx);
        if (!open.includes(role)) throw badRequest('Pick one of the open roles for this project');
      }
      const team = await teamsRepo.findByProject(projectId, tx);
      const existing = await teamsRepo.member(team.id, userId, tx);
      if (existing?.status === 'active') throw conflict('You are already on this team');
      if (existing?.status === 'requested') throw conflict('You have already asked to join');
      if (existing?.status === 'invited') throw conflict('You already have an invite, accept it instead');
      await teamsRepo.upsertMember({ teamId: team.id, userId, role: role || 'Member', status: 'requested' }, tx);
      const requester = await usersRepo.findById(userId, tx);
      return [await notificationsRepo.create({
        userId: project.ownerId,
        type: 'join_request',
        title: 'Join request',
        body: `${requester.name} wants to join ${project.title}${role ? ` as ${role}` : ''}`,
        data: { projectId, teamId: team.id, userId },
      }, tx)];
    });
    await deliverPush(notifications);
  },

  /** Owner approves or declines a join request. */
  async decideRequest(ownerId, teamId, memberId, approve) {
    const { notifications, workspaceId } = await transaction(async (tx) => {
      const { team, project } = await loadLocked(tx, teamId);
      if (project.ownerId !== ownerId) throw forbidden('Only the project owner can decide requests');
      const member = await teamsRepo.member(team.id, memberId, tx);
      if (member?.status !== 'requested') throw badRequest('There is no pending request from this user');
      let grantedWorkspaceId = null;
      if (approve) {
        await activate(tx, { project, teamId: team.id, userId: memberId, role: member.role });
        grantedWorkspaceId = (await workspacesRepo.findByTeamId(team.id, tx))?.id || null;
      } else {
        await teamsRepo.setStatus(team.id, memberId, 'declined', tx);
      }
      return {
        workspaceId: grantedWorkspaceId,
        notifications: [await notificationsRepo.create({
          userId: memberId,
          type: approve ? 'request_accepted' : 'request_declined',
          title: approve ? 'Request accepted' : 'Request declined',
          body: approve ? `You are now on the team for ${project.title}` : `Your request to join ${project.title} was declined`,
          data: { projectId: project.id, teamId: team.id },
        }, tx)],
      };
    });
    if (workspaceId) {
      await grantWorkspaceAccess(memberId, workspaceId);
      emitToWorkspace(workspaceId, 'workspace:member_joined', { workspaceId, userId: memberId });
    }
    await deliverPush(notifications);
  },

  /** Invitee accepts or declines an invite created by an approved AI proposal. */
  async respondToInvite(userId, teamId, accept) {
    const { notifications, workspaceId } = await transaction(async (tx) => {
      const { team, project } = await loadLocked(tx, teamId);
      const member = await teamsRepo.member(team.id, userId, tx);
      if (member?.status !== 'invited') throw badRequest('You have no pending invite for this team');
      let grantedWorkspaceId = null;
      if (accept) {
        await activate(tx, { project, teamId: team.id, userId, role: member.role });
        grantedWorkspaceId = (await workspacesRepo.findByTeamId(team.id, tx))?.id || null;
      } else {
        await teamsRepo.setStatus(team.id, userId, 'declined', tx);
      }
      const invitee = await usersRepo.findById(userId, tx);
      return {
        workspaceId: grantedWorkspaceId,
        notifications: [await notificationsRepo.create({
          userId: project.ownerId,
          type: accept ? 'invite_accepted' : 'invite_declined',
          title: accept ? 'Invite accepted' : 'Invite declined',
          body: `${invitee.name} ${accept ? 'joined' : 'declined to join'} ${project.title}`,
          data: { projectId: project.id, teamId: team.id },
        }, tx)],
      };
    });
    if (workspaceId) {
      await grantWorkspaceAccess(userId, workspaceId);
      emitToWorkspace(workspaceId, 'workspace:member_joined', { workspaceId, userId });
    }
    await deliverPush(notifications);
  },

  /** Active non-owner member leaves the team and loses workspace access immediately. */
  async leaveTeam(userId, teamId) {
    const workspaceId = await transaction(async (tx) => {
      const { team, project } = await loadLocked(tx, teamId);
      if (project.ownerId === userId) throw conflict('Project owners cannot leave their own team');
      const member = await teamsRepo.member(team.id, userId, tx);
      if (member?.status !== 'active') throw badRequest('You are not an active member of this team');
      await teamsRepo.removeMember(team.id, userId, tx);
      await projectsRepo.reopenRole(project.id, member.role, tx);
      if (project.status === 'full') await projectsRepo.setStatus(project.id, 'open', tx);
      const workspace = await workspacesRepo.findByTeamId(team.id, tx);
      if (workspace) await workspacesRepo.deleteReadStatusForWorkspace(workspace.id, userId, tx);
      return workspace?.id || null;
    });
    if (workspaceId) {
      await revokeWorkspaceAccess(userId, workspaceId);
      emitToWorkspace(workspaceId, 'workspace:member_removed', { workspaceId, userId });
    }
  },

  /** Team leader removes an active member and revokes their workspace access immediately. */
  async removeMember(leaderId, teamId, memberId) {
    const { notifications, workspaceId } = await transaction(async (tx) => {
      const { team, project } = await loadLocked(tx, teamId);
      if (project.ownerId !== leaderId) throw forbidden('Only the team leader can remove members');
      if (memberId === project.ownerId) throw conflict('Cannot remove the project owner');
      const member = await teamsRepo.member(team.id, memberId, tx);
      if (!member) throw notFound('Team member');
      await teamsRepo.removeMember(team.id, memberId, tx);
      if (member.status === 'active') {
        await projectsRepo.reopenRole(project.id, member.role, tx);
        if (project.status === 'full') await projectsRepo.setStatus(project.id, 'open', tx);
      }
      const workspace = await workspacesRepo.findByTeamId(team.id, tx);
      if (workspace) await workspacesRepo.deleteReadStatusForWorkspace(workspace.id, memberId, tx);
      const note = await notificationsRepo.create({
        userId: memberId,
        type: 'member_removed',
        title: 'Removed from team',
        body: `You were removed from ${project.title}`,
        data: { projectId: project.id, teamId: team.id },
      }, tx);
      return { notifications: [note], workspaceId: workspace?.id || null };
    });
    if (workspaceId) {
      await revokeWorkspaceAccess(memberId, workspaceId);
      emitToWorkspace(workspaceId, 'workspace:member_removed', { workspaceId, userId: memberId });
    }
    await deliverPush(notifications);
  },
};
