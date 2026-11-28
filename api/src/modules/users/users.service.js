import { transaction } from '../../db/index.js';
import { badRequest, notFound, unauthorized } from '../../lib/errors.js';
import { usersRepo, skillsRepo } from './users.repo.js';

export const usersService = {
  async getSelf(userId) {
    const user = await usersRepo.findSelf(userId);
    // A valid token for an account that no longer exists: tell the client to sign out.
    if (!user) throw unauthorized('This account no longer exists, sign in again');
    return user;
  },

  async getPublic(userId) {
    const user = await usersRepo.findById(userId);
    if (!user) throw notFound('User');
    return user;
  },

  async updateProfile(userId, input) {
    // Skills come from a fixed catalogue so matching compares like with like.
    let skillRows;
    if (input.skills) {
      const catalogue = new Map((await skillsRepo.all()).map((s) => [s.name.toLowerCase(), s.id]));
      const unknown = input.skills.filter((s) => !catalogue.has(s.name.toLowerCase())).map((s) => s.name);
      if (unknown.length) throw badRequest(`Unknown skills: ${unknown.join(', ')}`);
      const byId = new Map(input.skills.map((s) => [catalogue.get(s.name.toLowerCase()), s.level]));
      skillRows = [...byId].map(([skillId, level]) => ({ skillId, level }));
    }
    await transaction(async (tx) => {
      // Two saves at once would both delete-then-insert the same rows; the row lock makes them queue.
      if (!(await usersRepo.lock(userId, tx))) throw unauthorized('This account no longer exists, sign in again');
      await usersRepo.updateFields(userId, input, tx);
      if (skillRows) await usersRepo.replaceSkills(userId, skillRows, tx);
      if (input.availability) await usersRepo.replaceAvailability(userId, input.availability, tx);
    });
    return this.getSelf(userId);
  },

  search({ q, skill, page, limit }) {
    return usersRepo.search({ q, skill, limit, offset: (page - 1) * limit });
  },

  listSkills: () => skillsRepo.all(),
  saveDeviceToken: (userId, token) => usersRepo.saveDeviceToken(userId, token),
  deleteDeviceToken: (userId, token) => usersRepo.deleteDeviceToken(userId, token),
};
