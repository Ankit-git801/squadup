import { transaction } from '../../db/index.js';
import { notFound, forbidden } from '../../lib/errors.js';
import { grantWorkspaceAccess } from '../../realtime/socket.js';
import { teamsRepo } from '../teams/teams.repo.js';
import { generateJoinCode } from '../teams/teams.service.js';
import { workspacesRepo } from '../workspaces/workspaces.repo.js';
import { projectsRepo } from './projects.repo.js';

/** Create a project, its roles, its team (owner as first member), and its SquadSpace workspace atomically. */
export async function createProjectWithTeam(tx, { ownerId, title, domain, description, teamSize, roles }) {
  const projectId = await projectsRepo.create({ ownerId, title, domain, description, teamSize }, tx);
  await projectsRepo.addRoles(projectId, roles, tx);
  const teamId = await teamsRepo.create(projectId, generateJoinCode(), tx);
  await teamsRepo.upsertMember({ teamId, userId: ownerId, role: 'Owner', status: 'active' }, tx);
  const workspaceId = await workspacesRepo.createWithDefaults({ teamId, name: title, description, ownerId }, tx);
  return { projectId, teamId, workspaceId };
}

export const projectsService = {
  list({ q, domain, skill, status, page, limit }) {
    return projectsRepo.list({ q, domain, skill, status, limit, offset: (page - 1) * limit });
  },

  async create(ownerId, input) {
    const { projectId, workspaceId } = await transaction((tx) => createProjectWithTeam(tx, { ownerId, ...input }));
    await grantWorkspaceAccess(ownerId, workspaceId);
    return this.get(projectId, ownerId);
  },

  /** Project page. What the viewer sees of the team depends on who they are. */
  async get(projectId, viewerId) {
    const project = await projectsRepo.findById(projectId);
    if (!project) throw notFound('Project');
    const [team, members, workspace] = await Promise.all([
      teamsRepo.findByProject(projectId),
      teamsRepo.members(project.teamId),
      workspacesRepo.findByTeamId(project.teamId),
    ]);
    const isOwner = project.owner.id === viewerId;
    const mine = members.find((m) => m.userId === viewerId);
    const isActiveMember = mine?.status === 'active';
    return {
      ...project,
      isOwner,
      myStatus: mine?.status || null,
      workspaceId: isActiveMember && workspace ? workspace.id : null,
      // The join code is a capability: only people already on the team may see and share it.
      joinCode: isActiveMember ? team.joinCode : null,
      // Pending invites and requests are the owner's business only.
      members: members.filter((m) => m.status === 'active' || (isOwner && m.status !== 'declined')),
    };
  },

  async delete(projectId, userId) {
    const project = await projectsRepo.findById(projectId);
    if (!project) throw notFound('Project');
    if (project.owner.id !== userId) throw forbidden('Only the project owner can delete it');
    await projectsRepo.delete(projectId);
    return { success: true };
  },
};
