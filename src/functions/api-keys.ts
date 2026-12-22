// Keys that let a program act as one account, through the REST API and the MCP server.
import type { Db } from '../libs/db.ts';
import { sha256, token } from '../libs/crypto.ts';
import { AppError, notFound } from '../libs/errors.ts';
import { requireAccount } from './social.ts';
import type { User } from './users.ts';

const MAX_KEYS = 10;
const PREFIX = 'bph_';

/** Who is calling and what they may do. No `user` means a signed-out caller. */
export interface Actor { user?: User; canWrite: boolean; }

export const listApiKeys = (db: Db, userId: number) => db.all(
  'SELECT id, name, hint, can_write, created_at, last_used_at FROM api_keys WHERE user_id=? ORDER BY id', userId);

/** Returns the key itself, which cannot be read back later. */
export async function createApiKey(db: Db, user: User, name: string, canWrite: boolean) {
  requireAccount(user);
  const clean = name.trim();
  if (!clean || clean.length > 40) throw new AppError('Key names are 1 to 40 characters.');
  const key = PREFIX + token();
  await db.tx(async (q) => {
    if ((await q.get<{ n: number }>('SELECT COUNT(*) AS n FROM api_keys WHERE user_id=?', user.id))!.n >= MAX_KEYS) {
      throw new AppError(`You can have ${MAX_KEYS} keys at most. Revoke one first.`);
    }
    await q.run('INSERT INTO api_keys (user_id, name, key_hash, hint, can_write, created_at) VALUES (?,?,?,?,?,?)',
      user.id, clean, sha256(key), key.slice(-4), canWrite ? 1 : 0, Date.now());
  });
  return key;
}

export async function revokeApiKey(db: Db, userId: number, id: number) {
  const r = await db.run('DELETE FROM api_keys WHERE id=? AND user_id=?', id, userId);
  if (!r.changes) throw notFound();
}

/**
 * Who an `Authorization` header stands for. No header is a signed-out caller; a wrong one is refused, so a
 * typo never quietly reads as a stranger. A key never carries maintainer powers.
 */
export async function keyActor(db: Db, header: string | undefined): Promise<Actor> {
  if (!header) return { canWrite: false };
  const key = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
  const row = key?.startsWith(PREFIX) ? await db.get<User & { key_id: number; can_write: number }>(
    `SELECT u.*, k.id AS key_id, k.can_write FROM api_keys k JOIN users u ON u.id=k.user_id
     WHERE k.key_hash=? AND u.banned_at IS NULL`, sha256(key)) : undefined;
  if (!row) throw new AppError('Unknown or revoked API key.', 401);
  const { key_id: keyId, can_write: canWrite, ...user } = row;
  // At most one write a minute, however busy the key is.
  await db.run('UPDATE api_keys SET last_used_at=? WHERE id=? AND (last_used_at IS NULL OR last_used_at < ?)',
    Date.now(), keyId, Date.now() - 60_000);
  return { user: { ...user, role: 'user' }, canWrite: !!canWrite };
}
