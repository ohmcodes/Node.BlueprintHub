import type { Db, Query } from '../libs/db.ts';
import { hashPassword, sha256, slug, token, verifyPassword } from '../libs/crypto.ts';
import { AppError } from '../libs/errors.ts';

export interface User {
  id: number; username: string; email: string | null; password_hash: string | null;
  role: 'user' | 'admin'; is_guest: number; bio: string; avatar: string | null;
  theme_mode: string; theme_accent: string; theme_icon: string;
  banned_at: number | null; created_at: number;
  totp_secret: string | null; totp_pending: string | null; totp_last_step: number;
  email_verified_at: number | null;
}

export const ICON_COLORS = ['accent', 'white', 'cyan', 'violet', 'emerald', 'amber', 'rose'];
const RESERVED = /^(anonymous|admin|guest[-_])/i;

export function validatePassword(password: string) {
  if (password.length < 10 || password.length > 200) throw new AppError('Password must be 10 to 200 characters.');
}

function validate(username: string, email: string, password: string) {
  if (!/^[A-Za-z0-9_-]{3,30}$/.test(username)) throw new AppError('Username: 3-30 letters, numbers, - or _.');
  if (RESERVED.test(username)) throw new AppError('That username is reserved.');
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError('Enter a valid email address.');
  validatePassword(password);
}

/** Every account starts with one workspace and project, so pasting never needs setup. */
async function insertUser(q: Query, username: string, email: string | null, hash: string | null, guest: boolean) {
  const now = Date.now();
  const { id } = await q.run('INSERT INTO users (username, email, password_hash, is_guest, created_at) VALUES (?,?,?,?,?)',
    username, email, hash, guest ? 1 : 0, now);
  const ws = await q.run('INSERT INTO workspaces (user_id, name, created_at) VALUES (?,?,?)', id, 'Personal', now);
  await q.run('INSERT INTO projects (workspace_id, name, created_at) VALUES (?,?,?)', ws.id, 'General', now);
  return id;
}

export const getUser = (db: Db, id: number) => db.get<User>('SELECT * FROM users WHERE id = ?', id);

export const getUserByName = (db: Db, name: string) => db.get<User>('SELECT * FROM users WHERE username = ?', name);

export async function register(db: Db, username: string, email: string, password: string, current?: User) {
  validate(username, email, password);
  const hash = await hashPassword(password); // outside the transaction: it is deliberately slow
  return db.tx(async (q) => {
    const exceptId = current?.is_guest ? current.id : 0;
    if (await q.get('SELECT 1 FROM users WHERE username = ? AND id != ?', username, exceptId)) {
      throw new AppError('That username is taken.', 409);
    }
    if (await q.get('SELECT 1 FROM users WHERE email = ? AND id != ?', email, exceptId)) {
      throw new AppError('An account with that email already exists.', 409);
    }
    if (current?.is_guest) {
      // Upgrading keeps the same row, so everything the guest posted stays theirs.
      await q.run('UPDATE users SET username=?, email=?, password_hash=?, is_guest=0 WHERE id=?', username, email, hash, current.id);
      return current.id;
    }
    return insertUser(q, username, email, hash, false);
  });
}

export const createGuest = (db: Db) => db.tx((q) => insertUser(q, `guest-${slug(8)}`, null, null, true));

export async function login(db: Db, identity: string, password: string) {
  const user = await db.get<User>('SELECT * FROM users WHERE username = ? OR email = ?', identity, identity);
  const ok = await verifyPassword(password, user?.password_hash);
  if (!user || !ok) throw new AppError('Wrong username or password.', 401);
  if (user.banned_at) throw new AppError('This account has been banned.', 403);
  return user;
}

async function freeName(q: Query, email: string) {
  const base = email.split('@')[0].replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20);
  let name = base.length >= 3 && !RESERVED.test(base) ? base : `user-${slug(6)}`;
  while (await q.get('SELECT 1 FROM users WHERE username = ?', name)) name = `user-${slug(8)}`;
  return name;
}

/**
 * Sign in with a verified Google address. An existing password account is linked by email only once
 * its owner has verified that address; before that, someone else could have registered it first.
 */
export async function googleSignIn(db: Db, subject: string, email: string, current?: User) {
  return db.tx(async (q) => {
    const linked = await q.get<User>(
      `SELECT u.* FROM identities i JOIN users u ON u.id = i.user_id WHERE i.provider='google' AND i.subject=?`, subject);
    if (linked) {
      if (linked.banned_at) throw new AppError('This account has been banned.', 403);
      return linked.id;
    }
    const owner = await q.get<User>('SELECT * FROM users WHERE email = ?', email);
    let userId: number;
    if (current && !current.is_guest) {
      userId = current.id;
    } else if (owner?.email_verified_at) {
      if (owner.banned_at) throw new AppError('This account has been banned.', 403);
      userId = owner.id;
    } else if (owner) {
      throw new AppError('That email already has an account. Sign in with your password, then connect Google in your portal settings.', 409);
    } else if (current) {
      userId = current.id;
      await q.run('UPDATE users SET username=?, email=?, is_guest=0, email_verified_at=? WHERE id=?', await freeName(q, email), email, Date.now(), userId);
    } else {
      userId = await insertUser(q, await freeName(q, email), email, null, false);
      await q.run('UPDATE users SET email_verified_at=? WHERE id=?', Date.now(), userId);
    }
    await q.run(`INSERT INTO identities (provider, subject, user_id) VALUES ('google',?,?)`, subject, userId);
    return userId;
  });
}

export async function requestReset(db: Db, email: string) {
  const user = await db.get<User>('SELECT * FROM users WHERE email = ? AND banned_at IS NULL', email);
  if (!user) return null;
  const secret = token();
  await db.run('DELETE FROM password_resets WHERE user_id = ?', user.id);
  await db.run('INSERT INTO password_resets (id, user_id, expires_at) VALUES (?,?,?)', sha256(secret), user.id, Date.now() + 3_600_000);
  return { user, token: secret };
}

export async function resetPassword(db: Db, secret: string, password: string) {
  validatePassword(password);
  const hash = await hashPassword(password);
  await db.tx(async (q) => {
    const row = await q.get<{ user_id: number }>(
      'SELECT user_id FROM password_resets WHERE id = ? AND expires_at > ?', sha256(secret), Date.now());
    if (!row) throw new AppError('That reset link is invalid or has expired.');
    // The link came by mail, so the address is proven too.
    await q.run('UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?', hash, Date.now(), row.user_id);
    await q.run('DELETE FROM password_resets WHERE user_id = ?', row.user_id);
    await q.run('DELETE FROM sessions WHERE user_id = ?', row.user_id);
  });
}

export const updateProfile = (db: Db, userId: number, bio: string) =>
  db.run('UPDATE users SET bio = ? WHERE id = ?', bio.slice(0, 1000), userId);

export async function updateTheme(db: Db, userId: number, mode: string, accent: string, icon: string) {
  if (!['dark', 'light'].includes(mode) || !/^#[0-9a-f]{6}$/i.test(accent) || !ICON_COLORS.includes(icon)) {
    throw new AppError('Invalid theme.');
  }
  await db.run('UPDATE users SET theme_mode=?, theme_accent=?, theme_icon=? WHERE id=?', mode, accent, icon, userId);
}
