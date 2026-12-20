// Stars, favorites, votes, categories, comments, follows and notifications.
// Callers pass blueprints they got from getBlueprint, so visibility is already checked.
import type { Db, Row } from '../libs/db.ts';
import { AppError, forbidden, notFound } from '../libs/errors.ts';
import { curatedList } from './blueprints.ts';
import { notify, team } from './notify.ts';
import type { User } from './users.ts';

/** Guests may read, post and fork, but not act under a throwaway name. */
export function requireAccount(user: User) {
  if (user.is_guest) throw new AppError('Create an account to do that.', 403);
}

export const listCategories = (db: Db, userId: number) => db.all<{ id: number; name: string }>(
  'SELECT id, name FROM categories WHERE user_id=? ORDER BY name', userId);

export async function createCategory(db: Db, user: User, name: string) {
  const clean = name.trim();
  if (!clean || clean.length > 40) throw new AppError('Category names are 1 to 40 characters.');
  await db.tx(async (q) => {
    if ((await q.get<{ n: number }>('SELECT COUNT(*) AS n FROM categories WHERE user_id=?', user.id))!.n >= 50) {
      throw new AppError('You can have 50 categories at most.');
    }
    await q.run('INSERT OR IGNORE INTO categories (user_id, name) VALUES (?,?)', user.id, clean);
  });
}

export async function deleteCategory(db: Db, user: User, id: number) {
  await db.tx(async (q) => {
    if (!(await q.run('DELETE FROM categories WHERE id=? AND user_id=?', id, user.id)).changes) throw notFound();
    await q.run('UPDATE blueprints SET fork_category_id=NULL WHERE fork_category_id=?', id);
  });
}

async function ownCategory(db: Db, userId: number, id?: number) {
  if (!id) return null;
  if (!await db.get('SELECT 1 FROM categories WHERE id=? AND user_id=?', id, userId)) throw notFound();
  return id;
}

export const starOf = (db: Db, userId: number, blueprintId: number) =>
  db.get<{ category_id: number | null }>('SELECT category_id FROM stars WHERE user_id=? AND blueprint_id=?', userId, blueprintId);

/** Starring again moves the star to another category. */
export async function star(db: Db, user: User, bp: Row, categoryId?: number) {
  requireAccount(user);
  const category = await ownCategory(db, user.id, categoryId);
  await db.run(
    `INSERT INTO stars (user_id, blueprint_id, category_id, created_at) VALUES (?,?,?,?)
     ON CONFLICT (user_id, blueprint_id) DO UPDATE SET category_id=excluded.category_id`,
    user.id, bp.id, category, Date.now());
}

export const unstar = (db: Db, user: User, blueprintId: number) =>
  db.run('DELETE FROM stars WHERE user_id=? AND blueprint_id=?', user.id, blueprintId);

export const isFavorite = async (db: Db, userId: number, blueprintId: number) =>
  !!await db.get('SELECT 1 FROM favorites WHERE user_id=? AND blueprint_id=?', userId, blueprintId);

export async function setFavorite(db: Db, user: User, bp: Row, on: boolean) {
  requireAccount(user);
  if (!on) return void await db.run('DELETE FROM favorites WHERE user_id=? AND blueprint_id=?', user.id, bp.id);
  await db.run('INSERT OR IGNORE INTO favorites (user_id, blueprint_id, created_at) VALUES (?,?,?)', user.id, bp.id, Date.now());
}

export const voteOf = async (db: Db, userId: number, blueprintId: number) => (await db.get<{ value: number }>(
  'SELECT value FROM votes WHERE user_id=? AND blueprint_id=?', userId, blueprintId))?.value ?? 0;

/** 1 is up, -1 is down, 0 takes the vote back. */
export async function setVote(db: Db, user: User, bp: Row, value: number) {
  requireAccount(user);
  if (value === 0) return void await db.run('DELETE FROM votes WHERE user_id=? AND blueprint_id=?', user.id, bp.id);
  if (value !== 1 && value !== -1) throw new AppError('A vote is up or down.');
  await db.run(
    `INSERT INTO votes (user_id, blueprint_id, value, created_at) VALUES (?,?,?,?)
     ON CONFLICT (user_id, blueprint_id) DO UPDATE SET value=excluded.value`,
    user.id, bp.id, value, Date.now());
}

export async function setForkCategory(db: Db, user: User, bp: Row, categoryId?: number) {
  if (!bp.isOwner || !bp.forked_from) throw forbidden();
  await db.run('UPDATE blueprints SET fork_category_id=? WHERE id=?', await ownCategory(db, user.id, categoryId), bp.id);
}

export type LibraryTab = 'stars' | 'favorites' | 'forks' | 'shared';

export function library(db: Db, user: User, tab: LibraryTab, categoryId?: number) {
  const where: Record<LibraryTab, string> = {
    stars: `b.id IN (SELECT blueprint_id FROM stars WHERE user_id=?${categoryId ? ' AND category_id=?' : ''})`,
    favorites: 'b.id IN (SELECT blueprint_id FROM favorites WHERE user_id=?)',
    forks: `b.user_id=? AND b.forked_from IS NOT NULL${categoryId ? ' AND b.fork_category_id=?' : ''}`,
    shared: 'b.id IN (SELECT blueprint_id FROM collaborators WHERE user_id=?)',
  };
  // Only stars and forks are filed in categories.
  const params = (tab === 'stars' || tab === 'forks') && categoryId ? [user.id, categoryId] : [user.id];
  return curatedList(db, user, user.id, where[tab], params, 'b.updated_at DESC', 500);
}

export const listComments = (db: Db, blueprintId: number) => db.all(
  `SELECT c.id, c.user_id, c.body, c.created_at, u.username AS author FROM comments c JOIN users u ON u.id=c.user_id
   WHERE c.blueprint_id=? AND c.deleted_at IS NULL AND u.banned_at IS NULL ORDER BY c.id LIMIT 500`, blueprintId);

export async function addComment(db: Db, user: User, bp: Row, text: string) {
  requireAccount(user);
  const body = text.replace(/\r\n/g, '\n').trim();
  if (!body || body.length > 5000) throw new AppError('Comments are 1 to 5,000 characters.');
  return db.tx(async (q) => {
    const { id } = await q.run('INSERT INTO comments (blueprint_id, user_id, body, created_at) VALUES (?,?,?,?)',
      bp.id, user.id, body, Date.now());
    await notify(q, await team(q, bp.id), 'comment', user.id, bp.id);
    return id;
  });
}

/** The writer, the blueprint's owner and maintainers can remove a comment. */
export async function deleteComment(db: Db, user: User, bp: Row, id: number) {
  const comment = await db.get<{ user_id: number }>(
    'SELECT user_id FROM comments WHERE id=? AND blueprint_id=? AND deleted_at IS NULL', id, bp.id);
  if (!comment) throw notFound();
  if (comment.user_id !== user.id && !bp.isOwner && user.role !== 'admin') throw forbidden();
  await db.run('UPDATE comments SET deleted_at=? WHERE id=?', Date.now(), id);
}

export type FollowKind = 'author' | 'tag';

async function followTarget(db: Db, kind: string, name: string) {
  if (kind === 'author') {
    const author = await db.get<{ id: number }>('SELECT id FROM users WHERE username=? AND is_guest=0 AND banned_at IS NULL', name);
    if (!author) throw notFound();
    return String(author.id);
  }
  if (kind !== 'tag' || !/^[a-z0-9+#._-]{1,30}$/.test(name)) throw new AppError('Unknown thing to follow.');
  return name;
}

export async function setFollow(db: Db, user: User, kind: string, name: string, on: boolean) {
  requireAccount(user);
  const target = await followTarget(db, kind, name);
  if (kind === 'author' && target === String(user.id)) throw new AppError('You cannot follow yourself.');
  if (!on) return void await db.run('DELETE FROM follows WHERE user_id=? AND kind=? AND target=?', user.id, kind, target);
  if ((await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM follows WHERE user_id=?', user.id))!.n >= 500) {
    throw new AppError('You can follow 500 authors and tags at most.');
  }
  await db.run('INSERT OR IGNORE INTO follows (user_id, kind, target) VALUES (?,?,?)', user.id, kind, target);
}

export async function isFollowing(db: Db, userId: number, kind: FollowKind, name: string) {
  const target = kind === 'author' ? '(SELECT CAST(id AS TEXT) FROM users WHERE username=?)' : '?';
  return !!await db.get(`SELECT 1 FROM follows WHERE user_id=? AND kind=? AND target=${target}`, userId, kind, name);
}

export const listFollows = async (db: Db, userId: number) => ({
  authors: await db.all<{ name: string }>(
    `SELECT u.username AS name FROM follows f JOIN users u ON CAST(u.id AS TEXT)=f.target
     WHERE f.user_id=? AND f.kind='author' AND u.banned_at IS NULL ORDER BY name`, userId),
  tags: await db.all<{ name: string }>(`SELECT target AS name FROM follows WHERE user_id=? AND kind='tag' ORDER BY name`, userId),
});

export const unreadCount = async (db: Db, userId: number) => (await db.get<{ n: number }>(
  'SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND read_at IS NULL', userId))!.n;

/** Newest first. Anything the user may no longer see is left out, so titles do not leak. */
export async function notifications(db: Db, user: User) {
  const rows = await db.all(
    `SELECT n.*, a.username AS actor FROM notifications n LEFT JOIN users a ON a.id=n.actor_id
     WHERE n.user_id=? ORDER BY n.id DESC LIMIT 100`, user.id);
  if (!rows.length) return [];
  const ids = [...new Set(rows.map((r) => r.blueprint_id as number))];
  const visible = await curatedList(db, user, user.id, `b.id IN (${ids.map(() => '?').join(',')})`, ids);
  const byId = new Map(visible.map((b) => [b.id, b]));
  return rows.filter((r) => byId.has(r.blueprint_id)).map((r) => ({ ...r, blueprint: byId.get(r.blueprint_id)! }));
}

export const markAllRead = (db: Db, userId: number) =>
  db.run('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL', Date.now(), userId);
