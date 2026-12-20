import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { SQLInputValue } from 'node:sqlite';
import type { Config } from '../config.ts';
import type { Db, Query } from '../libs/db.ts';
import { AppError, notFound } from '../libs/errors.ts';
import type { User } from './users.ts';

const PURGE_AFTER = 30 * 86_400_000;

export const log = (q: Query, admin: User, action: string, detail = '') =>
  q.run('INSERT INTO admin_log (admin_id, action, detail, created_at) VALUES (?,?,?,?)', admin.id, action, detail, Date.now());

export async function overview(db: Db) {
  return (await db.get(`SELECT
    (SELECT COUNT(*) FROM users WHERE is_guest=0) AS users,
    (SELECT COUNT(*) FROM users WHERE is_guest=1) AS guests,
    (SELECT COUNT(*) FROM users WHERE banned_at IS NOT NULL) AS banned,
    (SELECT COUNT(*) FROM blueprints WHERE deleted_at IS NULL) AS blueprints,
    (SELECT COUNT(*) FROM reports WHERE resolved_at IS NULL) AS reports,
    (SELECT COUNT(*) FROM blueprints WHERE flags!='' AND deleted_at IS NULL) AS flagged,
    (SELECT COUNT(*) FROM messages WHERE resolved_at IS NULL) AS messages`))!;
}

export const searchUsers = (db: Db, term: string) => db.all(
  `SELECT u.id, u.username, u.email, u.role, u.is_guest, u.banned_at, u.ban_reason, u.created_at,
   (SELECT COUNT(*) FROM blueprints b WHERE b.user_id=u.id AND b.deleted_at IS NULL) AS count
   FROM users u WHERE instr(lower(u.username), lower(?)) > 0 OR instr(lower(ifnull(u.email,'')), lower(?)) > 0
   ORDER BY u.id DESC LIMIT 200`, term, term);

export async function setBan(db: Db, admin: User, userId: number, banned: boolean, reason = '') {
  await db.tx(async (q) => {
    const user = await q.get<User>('SELECT * FROM users WHERE id=?', userId);
    if (!user) throw notFound();
    if (banned && user.role === 'admin') throw new AppError('Maintainers cannot be banned here.');
    await q.run('UPDATE users SET banned_at=?, ban_reason=? WHERE id=?',
      banned ? Date.now() : null, banned ? reason.slice(0, 200) : null, userId);
    if (banned) await q.run('DELETE FROM sessions WHERE user_id=?', userId);
    await log(q, admin, banned ? 'ban' : 'unban', `${user.username} ${reason}`.trim());
  });
}

export const reviewQueue = async (db: Db) => ({
  reports: await db.all(`SELECT r.id, r.reason, r.created_at, b.slug, b.title, u.username AS author,
      rep.username AS reporter, b.hidden_at
    FROM reports r JOIN blueprints b ON b.id=r.blueprint_id JOIN users u ON u.id=b.user_id
    LEFT JOIN users rep ON rep.id=r.user_id
    WHERE r.resolved_at IS NULL AND b.deleted_at IS NULL ORDER BY r.id DESC LIMIT 200`),
  flagged: await db.all(`SELECT b.slug, b.title, b.flags, b.created_at, b.hidden_at, u.username AS author
    FROM blueprints b JOIN users u ON u.id=b.user_id WHERE b.flags!='' AND b.deleted_at IS NULL ORDER BY b.id DESC LIMIT 200`),
  removed: await db.all(`SELECT b.slug, b.title, b.hidden_at, b.deleted_at, u.username AS author
    FROM blueprints b JOIN users u ON u.id=b.user_id WHERE b.hidden_at IS NOT NULL OR b.deleted_at IS NOT NULL
    ORDER BY b.id DESC LIMIT 200`),
});

const ACTIONS: Record<string, { sql: string; stamped: boolean }> = {
  hide: { sql: 'UPDATE blueprints SET hidden_at=? WHERE slug=?', stamped: true },
  delete: { sql: 'UPDATE blueprints SET deleted_at=? WHERE slug=?', stamped: true },
  restore: { sql: 'UPDATE blueprints SET hidden_at=NULL, deleted_at=NULL WHERE slug=?', stamped: false },
  dismiss: { sql: "UPDATE blueprints SET flags='' WHERE slug=?", stamped: false },
};

export async function moderate(db: Db, admin: User, slug: string, action: string) {
  const step = ACTIONS[action];
  if (!step) throw new AppError('Unknown action.');
  await db.tx(async (q) => {
    const params = step.stamped ? [Date.now(), slug] : [slug];
    if (!(await q.run(step.sql, ...params)).changes) throw notFound();
    // Any decision closes the open reports for that blueprint.
    await q.run('UPDATE reports SET resolved_at=? WHERE resolved_at IS NULL AND blueprint_id=(SELECT id FROM blueprints WHERE slug=?)',
      Date.now(), slug);
    await log(q, admin, `blueprint:${action}`, slug);
  });
}

/** WHERE clauses shared by the preview count and the delete, so they always agree. */
function targets(now: number): Record<string, { table: string; where: string; params: SQLInputValue[] }> {
  return {
    expired: { table: 'blueprints', where: 'expires_at IS NOT NULL AND expires_at <= ? AND deleted_at IS NULL', params: [now] },
    purge: { table: 'blueprints', where: 'deleted_at IS NOT NULL AND deleted_at <= ?', params: [now - PURGE_AFTER] },
    sessions: { table: 'sessions', where: 'expires_at <= ?', params: [now] },
    resets: { table: 'password_resets', where: 'expires_at <= ?', params: [now] },
    guests: {
      table: 'users',
      where: `is_guest=1 AND created_at <= ? AND NOT EXISTS (SELECT 1 FROM blueprints b WHERE b.user_id=users.id)
        AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id=users.id AND s.expires_at > ?)`,
      params: [now - 86_400_000, now],
    },
  };
}

/** Full paths of avatar and blueprint image files that no row points to. */
async function orphanUploads(db: Db, config: Config) {
  const used = new Set((await db.all<{ file: string }>(
    'SELECT avatar AS file FROM users WHERE avatar IS NOT NULL UNION SELECT file FROM images')).map((r) => r.file));
  const orphans: string[] = [];
  for (const dir of [config.uploadDir, config.mediaDir]) {
    for (const file of await readdir(dir).catch(() => [] as string[])) {
      // Skip very new files: an upload may not be linked to its row yet.
      const path = join(dir, file);
      if (!used.has(file) && Date.now() - (await stat(path)).mtimeMs > 3_600_000) orphans.push(path);
    }
  }
  return orphans;
}

export async function cleanupPreview(db: Db, config: Config) {
  const counts: Record<string, number> = {};
  for (const [name, t] of Object.entries(targets(Date.now()))) {
    counts[name] = (await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t.table} WHERE ${t.where}`, ...t.params))!.n;
  }
  counts.uploads = (await orphanUploads(db, config)).length;
  return counts;
}

export async function cleanup(db: Db, config: Config, admin: User, names: string[]) {
  const now = Date.now();
  const all = targets(now);
  const done: string[] = [];
  await db.tx(async (q) => {
    for (const name of names) {
      const t = all[name];
      if (!t) continue;
      if (name === 'expired') {
        // Expired posts go to the trash first and are purged 30 days later.
        const r = await q.run(`UPDATE blueprints SET deleted_at=? WHERE ${t.where}`, now, ...t.params);
        done.push(`expired:${r.changes}`);
        continue;
      }
      if (name === 'purge') await q.run(`DELETE FROM blueprints_fts WHERE rowid IN (SELECT id FROM blueprints WHERE ${t.where})`, ...t.params);
      done.push(`${name}:${(await q.run(`DELETE FROM ${t.table} WHERE ${t.where}`, ...t.params)).changes}`);
    }
  });
  if (names.includes('uploads')) {
    const orphans = await orphanUploads(db, config);
    for (const path of orphans) await rm(path, { force: true });
    done.push(`uploads:${orphans.length}`);
  }
  await log(db, admin, 'cleanup', done.join(' '));
  return done;
}

export const inbox = (db: Db) => db.all('SELECT * FROM messages WHERE resolved_at IS NULL ORDER BY id DESC LIMIT 200');

export async function closeMessage(db: Db, admin: User, id: number) {
  await db.run('UPDATE messages SET resolved_at=? WHERE id=?', Date.now(), id);
  await log(db, admin, 'message:close', String(id));
}

export const adminLog = (db: Db) => db.all(
  'SELECT l.*, u.username AS admin FROM admin_log l LEFT JOIN users u ON u.id=l.admin_id ORDER BY l.id DESC LIMIT 200');

/** Portable export without password hashes, sessions or reset tokens. */
export async function exportJson(db: Db) {
  return {
    exportedAt: new Date().toISOString(),
    users: await db.all('SELECT id, username, email, role, is_guest, bio, banned_at, created_at FROM users'),
    workspaces: await db.all('SELECT * FROM workspaces'),
    projects: await db.all('SELECT * FROM projects'),
    blueprints: await db.all('SELECT * FROM blueprints'),
    versions: await db.all('SELECT * FROM blueprint_versions'),
    tags: await db.all('SELECT bt.blueprint_id, t.name FROM blueprint_tags bt JOIN tags t ON t.id=bt.tag_id'),
    categories: await db.all('SELECT * FROM categories'),
    stars: await db.all('SELECT * FROM stars'),
    favorites: await db.all('SELECT * FROM favorites'),
    votes: await db.all('SELECT * FROM votes'),
    comments: await db.all('SELECT * FROM comments'),
    collaborators: await db.all('SELECT * FROM collaborators'),
    links: await db.all('SELECT * FROM links'),
    images: await db.all('SELECT * FROM images'),
    collections: await db.all('SELECT * FROM collections'),
    collectionItems: await db.all('SELECT * FROM collection_items'),
    follows: await db.all('SELECT * FROM follows'),
  };
}
