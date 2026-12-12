import bcrypt from 'bcryptjs';

const BCRYPT_ROUNDS = 12;
const DUMMY_PASSWORD_HASH = '$2b$12$tBzlr57h3fi4t2KBM9GWNOzjmFxxg1HphwvXzf2z.x2uYFKzEIZIK';

export function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export function verifyPassword(password, passwordHash = DUMMY_PASSWORD_HASH) {
  return bcrypt.compare(password, passwordHash);
}
