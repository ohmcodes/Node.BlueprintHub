// What people can do with their own account as a whole: take their data away, or remove it.
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from '../config.ts';
import type { Db } from '../libs/db.ts';
import { verifyPassword } from '../libs/crypto.ts';
import { AppError } from '../libs/errors.ts';
import { curatedList } from './blueprints.ts';
import type { User } from './users.ts';

const base64 = async (dir: string, file: string) => (await readFile(join(dir, file)).catch(() => null))?.toString('base64') ?? null;

/**
 * Everything the site holds about one person. Other people's work is named only by address,
 * and only while the person may still open it.
 */
export async function exportData(db: Db, config: Config, user: User) {
  const mine = (sql: string) => db.all(sql, user.id);
  const blueprints = await mine('SELECT * FROM blueprints WHERE user_id=? ORDER BY id');
  const own = 'blueprint_id IN (SELECT id FROM blueprints WHERE user_id=?)';
  const versions = await mine(`SELECT blueprint_id, version, content, reason, created_at FROM blueprint_versions WHERE ${own} ORDER BY blueprint_id, version`);
  const tags = await mine(`SELECT bt.blueprint_id, t.name FROM blueprint_tags bt JOIN tags t ON t.id=bt.tag_id WHERE ${own}`);
  const images = await db.all<{ blueprint_id: number; file: string }>(`SELECT blueprint_id, file FROM images WHERE ${own}`, user.id);

  const stars = await mine('SELECT blueprint_id, category_id, created_at FROM stars WHERE user_id=?');
  const favorites = await mine('SELECT blueprint_id, created_at FROM favorites WHERE user_id=?');
  const votes = await mine('SELECT blueprint_id, value, created_at FROM votes WHERE user_id=?');
  const comments = await mine('SELECT blueprint_id, body, created_at, deleted_at FROM comments WHERE user_id=?');
  const items = await mine(`SELECT collection_id, blueprint_id, added_at FROM collection_items
    WHERE collection_id IN (SELECT id FROM collections WHERE user_id=?)`);
  const shared = await mine('SELECT blueprint_id, created_at FROM collaborators WHERE user_id=?');
  const edits = await mine(`SELECT v.blueprint_id, v.version, v.reason, v.created_at FROM blueprint_versions v
    JOIN blueprints b ON b.id=v.blueprint_id WHERE v.user_id=? AND b.user_id != v.user_id`);
  const reports = await mine('SELECT blueprint_id, reason, created_at, resolved_at FROM reports WHERE user_id=?');

  const ids = [...new Set([stars, favorites, votes, comments, items, shared, edits, reports].flat().map((r) => r.blueprint_id as number))];
  const visible = ids.length
    ? await curatedList(db, user, user.id, `b.id IN (${ids.map(() => '?').join(',')})`, ids, 'b.id', ids.length)
    : [];
  const addresses = new Map(visible.map((b) => [b.id, `${config.baseUrl}/blueprint/${b.slug}`]));
  const named = (rows: Record<string, any>[]) => rows.map(({ blueprint_id, ...row }) => ({ blueprint: addresses.get(blueprint_id) ?? null, ...row }));

  return {
    exportedAt: new Date().toISOString(),
    account: {
      username: user.username, email: user.email, role: user.role, guest: !!user.is_guest, bio: user.bio,
      createdAt: user.created_at, theme: { mode: user.theme_mode, accent: user.theme_accent, icon: user.theme_icon },
      avatar: user.avatar ? { file: user.avatar, base64: await base64(config.uploadDir, user.avatar) } : null,
      signIns: await mine('SELECT provider, subject FROM identities WHERE user_id=?'),
      apiKeys: await mine('SELECT name, hint, can_write, created_at, last_used_at FROM api_keys WHERE user_id=?'),
    },
    workspaces: await mine('SELECT * FROM workspaces WHERE user_id=?'),
    projects: await mine('SELECT p.* FROM projects p JOIN workspaces w ON w.id=p.workspace_id WHERE w.user_id=?'),
    // ponytail: images are inlined, so the whole export is held in memory; stream a zip if accounts grow large.
    blueprints: await Promise.all(blueprints.map(async (bp) => ({
      ...bp,
      tags: tags.filter((t) => t.blueprint_id === bp.id).map((t) => t.name),
      versions: versions.filter((v) => v.blueprint_id === bp.id).map(({ blueprint_id, ...v }) => v),
      images: await Promise.all(images.filter((i) => i.blueprint_id === bp.id)
        .map(async (i) => ({ file: i.file, base64: await base64(config.mediaDir, i.file) }))),
    }))),
    categories: await mine('SELECT id, name FROM categories WHERE user_id=?'),
    stars: named(stars),
    favorites: named(favorites),
    votes: named(votes),
    comments: named(comments),
    collections: await mine('SELECT id, slug, name, description, visibility, created_at FROM collections WHERE user_id=?'),
    collectionItems: named(items),
    follows: await mine(`SELECT f.kind, CASE f.kind WHEN 'author' THEN u.username ELSE f.target END AS name
      FROM follows f LEFT JOIN users u ON f.kind='author' AND CAST(u.id AS TEXT)=f.target WHERE f.user_id=?`),
    sharedWithYou: named(shared),
    yourEditsToOthers: named(edits),
    reports: named(reports),
    notifications: await mine('SELECT kind, created_at, read_at FROM notifications WHERE user_id=?'),
  };
}

/**
 * Removes the account and everything it owns, at once and for good. Forks other people made stay theirs,
 * and versions this person saved on other blueprints stay without a name. Backups keep a copy until they rotate.
 */
export async function deleteAccount(db: Db, config: Config, user: User, confirm: string, password: string) {
  if (confirm.trim().toLowerCase() !== user.username.toLowerCase()) throw new AppError('Type your username exactly to confirm.');
  // Outside the transaction: password checking is deliberately slow.
  if (user.password_hash && !await verifyPassword(password, user.password_hash)) throw new AppError('Wrong password.', 401);

  const files = await db.tx(async (q) => {
    if (user.role === 'admin' && !await q.get(`SELECT 1 FROM users WHERE role='admin' AND id != ?`, user.id)) {
      throw new AppError('You are the only maintainer. Promote someone else first.', 409);
    }
    const found = (await q.all<{ file: string }>(
      'SELECT i.file FROM images i JOIN blueprints b ON b.id=i.blueprint_id WHERE b.user_id=?', user.id))
      .map((row) => join(config.mediaDir, row.file));
    if (user.avatar) found.push(join(config.uploadDir, user.avatar));
    // Neither of these follows the foreign keys. Ids can be reused, so follows must not be left behind.
    await q.run('DELETE FROM blueprints_fts WHERE rowid IN (SELECT id FROM blueprints WHERE user_id=?)', user.id);
    await q.run(`DELETE FROM follows WHERE kind='author' AND target=?`, String(user.id));
    await q.run('DELETE FROM users WHERE id=?', user.id);
    return found;
  });
  for (const file of files) await rm(file, { force: true });
}
