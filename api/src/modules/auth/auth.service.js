import bcrypt from 'bcryptjs';
import { conflict, unauthorized } from '../../lib/errors.js';
import { signToken } from '../../middleware/auth.js';
import { usersRepo } from '../users/users.repo.js';

const BCRYPT_ROUNDS = 10;
// Compared against when the email is unknown, so both failure paths take the same time.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', BCRYPT_ROUNDS);

export const authService = {
  async register({ name, email, password, githubUrl = '', linkedinUrl = '' }) {
    const normalised = email.toLowerCase();
    if (await usersRepo.findCredentialsByEmail(normalised)) throw conflict('An account with this email already exists');
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    let userId;
    try {
      userId = await usersRepo.create({ name, email: normalised, passwordHash, githubUrl, linkedinUrl });
    } catch (err) {
      // Two sign-ups with the same email at the same moment: the unique index decides.
      if (err?.code === '23505') throw conflict('An account with this email already exists');
      throw err;
    }
    return { token: signToken(userId), user: await usersRepo.findSelf(userId) };
  },

  async login({ email, password }) {
    const found = await usersRepo.findCredentialsByEmail(email.toLowerCase());
    const ok = await bcrypt.compare(password, found?.passwordHash || DUMMY_HASH);
    if (!found || !ok) throw unauthorized('Wrong email or password');
    return { token: signToken(found.id), user: await usersRepo.findSelf(found.id) };
  },
};
