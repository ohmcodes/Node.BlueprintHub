// What hangs off one blueprint: collaborators, related links and images.
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from '../config.ts';
import type { Db, Row } from '../libs/db.ts';
import { slug as randomName } from '../libs/crypto.ts';
import { AppError, forbidden, notFound } from '../libs/errors.ts';
import { imageType, MAX_IMAGE_BYTES, MAX_IMAGES } from '../libs/images.ts';
import { createBlueprint, curatedList, getBlueprint, type BlueprintInput } from './blueprints.ts';
import { notify } from './notify.ts';
import { requireAccount } from './social.ts';
import type { User } from './users.ts';

const MAX_COLLABORATORS = 20;
const MAX_LINKS = 30;

const count = async (db: Db, table: 'collaborators' | 'links' | 'images', blueprintId: number) =>
  (await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE blueprint_id=?`, blueprintId))!.n;

export const listCollaborators = (db: Db, blueprintId: number) => db.all<{ id: number; username: string }>(
  `SELECT u.id, u.username FROM collaborators c JOIN users u ON u.id=c.user_id
   WHERE c.blueprint_id=? AND u.banned_at IS NULL ORDER BY u.username`, blueprintId);

export async function addCollaborator(db: Db, user: User, bp: Row, username: string) {
  requireAccount(user);
  if (!bp.isOwner) throw forbidden();
  const other = await db.get<{ id: number }>(
    'SELECT id FROM users WHERE username=? AND is_guest=0 AND banned_at IS NULL', username.trim());
  if (!other) throw new AppError('No account with that username.');
  if (other.id === user.id) throw new AppError('You already own this blueprint.');
  if (await count(db, 'collaborators', bp.id) >= MAX_COLLABORATORS) throw new AppError('Too many collaborators.');
  await db.tx(async (q) => {
    const added = await q.run('INSERT OR IGNORE INTO collaborators (blueprint_id, user_id, created_at) VALUES (?,?,?)',
      bp.id, other.id, Date.now());
    if (added.changes) await notify(q, [other.id], 'collaborator', user.id, bp.id);
  });
}

/** The owner removes anyone; a collaborator can remove themselves. */
export async function removeCollaborator(db: Db, user: User, bp: Row, userId: number) {
  if (!bp.isOwner && user.id !== userId) throw forbidden();
  const r = await db.run('DELETE FROM collaborators WHERE blueprint_id=? AND user_id=?', bp.id, userId);
  if (!r.changes) throw notFound();
}

/** `target` is a slug or a pasted blueprint address. */
export async function addLink(db: Db, user: User, bp: Row, target: string) {
  if (!bp.canEdit) throw forbidden();
  const wanted = /(?:\/blueprint\/)?([A-Za-z0-9_-]+)\/?(?:\?.*)?$/.exec(target.trim())?.[1];
  if (!wanted) throw new AppError('Paste the address of a blueprint.');
  const other = await getBlueprint(db, wanted, user);
  if (other.id === bp.id) throw new AppError('A blueprint cannot link to itself.');
  if (await count(db, 'links', bp.id) >= MAX_LINKS) throw new AppError('Too many links.');
  await db.run('INSERT OR IGNORE INTO links (blueprint_id, target_id) VALUES (?,?)', bp.id, other.id);
}

export async function removeLink(db: Db, bp: Row, targetId: number) {
  if (!bp.canEdit) throw forbidden();
  // A link between one owner's blueprints shows from both ends, so either end may remove it.
  const r = await db.run('DELETE FROM links WHERE (blueprint_id=? AND target_id=?) OR (blueprint_id=? AND target_id=?)',
    bp.id, targetId, targetId, bp.id);
  if (!r.changes) throw notFound();
}

/**
 * Links added by hand, then blueprints that use the same project assets. A link shows on the page it was
 * added to; it shows on the other end only when both belong to one person, so nobody can attach their
 * blueprint to someone else's page.
 */
export async function related(db: Db, bp: Row, viewer?: User) {
  const manual = await curatedList(db, viewer, bp.user_id,
    `b.id IN (SELECT target_id FROM links WHERE blueprint_id=?)
      OR (b.user_id=? AND b.id IN (SELECT blueprint_id FROM links WHERE target_id=?))`,
    [bp.id, bp.user_id, bp.id], 'b.title', 60);
  const shared = `(SELECT COUNT(*) FROM asset_refs a JOIN asset_refs mine ON mine.ref=a.ref
    WHERE a.blueprint_id=b.id AND mine.blueprint_id=${Number(bp.id)})`;
  // Curator 0 is nobody, so only public matches (and the viewer's own) are suggested.
  const skip = [bp.id, ...manual.map((m) => m.id)];
  const detected = await curatedList(db, viewer, 0,
    `b.id NOT IN (${skip.map(() => '?').join(',')}) AND b.id IN (SELECT a.blueprint_id FROM asset_refs a
      JOIN asset_refs mine ON mine.ref=a.ref WHERE mine.blueprint_id=?)`,
    [...skip, bp.id], `${shared} DESC, b.id DESC`, 8);
  return { manual, detected };
}

export const listImages = (db: Db, blueprintId: number) =>
  db.all<{ id: number; file: string }>('SELECT id, file FROM images WHERE blueprint_id=? ORDER BY id', blueprintId);

const tooMany = () => new AppError(`A blueprint can have ${MAX_IMAGES} images.`);

/** A new file name for an upload, or a refusal. */
function imageName(data: Buffer) {
  const type = imageType(data);
  if (!type || data.length > MAX_IMAGE_BYTES) throw new AppError('Use a PNG, JPEG or WebP image up to 1 MB.');
  return `${randomName(20)}.${type}`;
}

/** A new blueprint with its screenshots. Nothing stays in the media folder unless the blueprint is saved. */
export async function createWithImages(db: Db, config: Config, user: User, input: BlueprintInput, images: Buffer[]) {
  if (images.length && user.is_guest) throw new AppError('Create an account to add images.', 403);
  if (images.length > MAX_IMAGES) throw tooMany();
  const files = images.map((data) => ({ name: imageName(data), data }));
  try {
    for (const { name, data } of files) await writeFile(join(config.mediaDir, name), data);
    return await createBlueprint(db, user, input, config.maxPasteBytes, files.map((f) => f.name));
  } catch (error) {
    for (const { name } of files) await rm(join(config.mediaDir, name), { force: true });
    throw error;
  }
}

export async function addImage(db: Db, config: Config, bp: Row, data: Buffer) {
  if (!bp.canEdit) throw forbidden();
  const file = imageName(data);
  if (await count(db, 'images', bp.id) >= MAX_IMAGES) throw tooMany();
  await writeFile(join(config.mediaDir, file), data);
  // Counted again in the insert: uploads sent together all pass the check above.
  const added = await db.run(`INSERT INTO images (blueprint_id, file, created_at)
    SELECT ?,?,? WHERE (SELECT COUNT(*) FROM images WHERE blueprint_id=?) < ?`,
    bp.id, file, Date.now(), bp.id, MAX_IMAGES);
  if (!added.changes) {
    await rm(join(config.mediaDir, file), { force: true });
    throw tooMany();
  }
}

export async function getImage(db: Db, blueprintId: number, id: number) {
  const image = await db.get<{ file: string }>('SELECT file FROM images WHERE id=? AND blueprint_id=?', id, blueprintId);
  if (!image) throw notFound();
  return image;
}

export async function removeImage(db: Db, config: Config, bp: Row, id: number) {
  if (!bp.canEdit) throw forbidden();
  const { file } = await getImage(db, bp.id, id);
  await db.run('DELETE FROM images WHERE id=?', id);
  await rm(join(config.mediaDir, file), { force: true });
}
