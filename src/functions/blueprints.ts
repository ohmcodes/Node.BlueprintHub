import type { SQLInputValue } from 'node:sqlite';
import type { Db, Query, Row } from '../libs/db.ts';
import { sha256, slug as newSlug } from '../libs/crypto.ts';
import { AppError, forbidden, notFound } from '../libs/errors.ts';
import { BLUEPRINT_TYPES, CLASS_TAGS, ENGINE_VERSIONS, EXPIRATIONS, VISIBILITIES } from './constants.ts';
import { detectType, findSecrets, isGraphText } from './detect.ts';
import { assetRefs } from './graph.ts';
import { graphProblem } from '../../public/js/viewer/graphs.js';
import { notify, team } from './notify.ts';
import type { User } from './users.ts';

export interface BlueprintInput {
  title: string; content: string; ue_version: string; class_tag?: string; description?: string;
  visibility: string; project_id?: number; tags?: string; expiration?: string;
  confirm_secrets?: boolean; reason?: string; video_url?: string; base_revision?: number;
  replicated?: string;
}

export class SecretsFound extends AppError {
  constructor(found: string[]) {
    super(`This looks like it contains secrets (${found.join(', ')}). Remove them, or tick the box to save anyway.`, 422);
  }
}

export class VersionConflict extends AppError {
  currentVersion: number;
  currentRevision: number;
  constructor(currentVersion: number, currentRevision: number) {
    super(`Someone else saved first (the blueprint is at version ${currentVersion}). `
      + 'Your text is kept below. Compare it, then save again to replace theirs.', 409);
    this.currentVersion = currentVersion;
    this.currentRevision = currentRevision;
  }
}

// The most restrictive of blueprint, project and workspace wins.
const rank = (column: string) => `CASE ${column} WHEN 'private' THEN 2 WHEN 'unlisted' THEN 1 ELSE 0 END`;
const EFFECTIVE = `MAX(${rank('b.visibility')}, ${rank('p.visibility')}, ${rank('w.visibility')})`;
const SELECT = `SELECT b.*, u.username AS author, u.banned_at AS author_banned, p.name AS project_name,
  w.id AS workspace_id, w.name AS workspace_name, ${EFFECTIVE} AS effective_rank,
  (SELECT group_concat(t.name, ',') FROM blueprint_tags bt JOIN tags t ON t.id = bt.tag_id WHERE bt.blueprint_id = b.id) AS tags,
  (SELECT COUNT(*) FROM stars s JOIN users su ON su.id = s.user_id WHERE s.blueprint_id = b.id AND su.banned_at IS NULL) AS stars,
  (SELECT COALESCE(SUM(v.value), 0) FROM votes v JOIN users vu ON vu.id = v.user_id WHERE v.blueprint_id = b.id AND vu.banned_at IS NULL) AS score,
  (SELECT COUNT(*) FROM comments c JOIN users cu ON cu.id = c.user_id
    WHERE c.blueprint_id = b.id AND c.deleted_at IS NULL AND cu.banned_at IS NULL) AS comments,
  (SELECT COUNT(*) FROM blueprints f WHERE f.forked_from = b.id AND f.deleted_at IS NULL) AS forks
  FROM blueprints b JOIN users u ON u.id = b.user_id
  JOIN projects p ON p.id = b.project_id JOIN workspaces w ON w.id = p.workspace_id`;
/** What anyone may see in a list. Takes one parameter: the current time. */
const LISTABLE = `b.deleted_at IS NULL AND b.hidden_at IS NULL AND u.banned_at IS NULL
  AND (b.expires_at IS NULL OR b.expires_at > ?) AND ${EFFECTIVE} = 0`;
const COLLABORATES = 'EXISTS (SELECT 1 FROM collaborators k WHERE k.blueprint_id = b.id AND k.user_id = ?)';

/**
 * What `viewer` may see in a list someone put together (stars, a collection, links, notifications).
 * Unlisted items of others appear only when the list's owner is also their author, so nobody can
 * publish another person's link-only blueprint by adding it to a list. Matches `curatedParams`.
 */
const CURATED = `b.deleted_at IS NULL AND (b.user_id = ? OR (b.hidden_at IS NULL AND u.banned_at IS NULL
  AND (b.expires_at IS NULL OR b.expires_at > ?)
  AND (${EFFECTIVE} = 0 OR ${COLLABORATES} OR (${EFFECTIVE} = 1 AND b.user_id = ?))))`;
const curatedParams = (viewer: number, curator: number): SQLInputValue[] => [viewer, Date.now(), viewer, curator];

/** A list filtered by `CURATED`. `clause` narrows it; `curator` is who chose the items. */
export function curatedList(db: Db, viewer: User | undefined, curator: number, clause: string,
  params: SQLInputValue[], order = 'b.updated_at DESC', limit = 200) {
  return db.all(`${SELECT} WHERE ${CURATED} AND (${clause}) ORDER BY ${order} LIMIT ?`,
    ...curatedParams(viewer?.id ?? 0, curator), ...params, limit);
}

export const parseTags = (raw: string) => [...new Set(raw.split(',')
  .map((t) => t.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9+#._-]/g, '').slice(0, 30))
  .filter(Boolean))].slice(0, 10);

/** Variable names as typed, comma or line separated. */
export const parseNames = (raw: string) => [...new Set(raw.split(/[,\n]/)
  .map((n) => n.replace(/[^\p{L}\p{N}_ ?]/gu, '').trim().slice(0, 64))
  .filter(Boolean))].slice(0, 50).join(', ');

function validate(input: BlueprintInput, user: User, maxBytes: number) {
  const title = input.title.trim();
  if (!title || title.length > 120) throw new AppError('Title must be 1 to 120 characters.');
  if (Buffer.byteLength(input.content) > maxBytes) throw new AppError(`Paste is larger than ${maxBytes} bytes.`, 413);
  if (!isGraphText(input.content)) throw new AppError('That does not look like Unreal graph text (no "Begin Object" blocks).');
  const problem = graphProblem(input.content);
  if (problem) throw new AppError(problem);
  if (!ENGINE_VERSIONS.includes(input.ue_version)) throw new AppError('Pick an engine version.');
  if (input.class_tag && !CLASS_TAGS.includes(input.class_tag)) throw new AppError('Unknown class.');
  if (!(VISIBILITIES as readonly string[]).includes(input.visibility)) throw new AppError('Invalid visibility.');
  if (user.is_guest && input.visibility === 'private') {
    throw new AppError('Guests can post public or unlisted. Create an account for private blueprints.');
  }
  if (input.video_url && !/^https:\/\/[^\s"'<>]{4,300}$/.test(input.video_url)) {
    throw new AppError('The video link must be an https:// address.');
  }
  if ((input.description ?? '').length > 20_000) throw new AppError('Description is too long (20,000 characters at most).');
  const secrets = findSecrets(`${input.content}\n${input.description ?? ''}`);
  if (secrets.length && !input.confirm_secrets) throw new SecretsFound(secrets);
  return title;
}

async function ownedProject(q: Query, userId: number, projectId?: number) {
  const row = await q.get<{ id: number }>(
    `SELECT p.id FROM projects p JOIN workspaces w ON w.id=p.workspace_id
     WHERE w.user_id=? ${projectId ? 'AND p.id=?' : ''} ORDER BY p.id LIMIT 1`,
    userId, ...(projectId ? [projectId] : []));
  if (!row) throw new AppError('Unknown project.');
  return row.id;
}

async function saveRefs(q: Query, id: number, content: string) {
  await q.run('DELETE FROM asset_refs WHERE blueprint_id=?', id);
  for (const ref of assetRefs(content)) await q.run('INSERT INTO asset_refs (blueprint_id, ref) VALUES (?,?)', id, ref);
  await q.run('UPDATE blueprints SET analysed=1 WHERE id=?', id);
}

/** Rows saved before asset references were stored get them once, at start-up. */
export async function analyseOldBlueprints(db: Db) {
  const rows = await db.all<{ id: number; content: string }>(
    `SELECT b.id, v.content FROM blueprints b JOIN blueprint_versions v
     ON v.blueprint_id=b.id AND v.version=b.current_version WHERE b.analysed=0`);
  for (const row of rows) await db.tx((q) => saveRefs(q, row.id, row.content));
}

/** Tells followers of the author or a tag, once, the first time a blueprint is publicly listed. */
async function announce(q: Query, id: number) {
  const bp = await q.get(`${SELECT} WHERE b.id=? AND b.announced=0 AND ${LISTABLE}`, id, Date.now());
  if (!bp) return;
  const followers = await q.all<{ user_id: number }>(
    `SELECT user_id FROM follows WHERE (kind='author' AND target=?) OR (kind='tag' AND target IN
      (SELECT t.name FROM blueprint_tags bt JOIN tags t ON t.id=bt.tag_id WHERE bt.blueprint_id=?))`,
    String(bp.user_id), id);
  await notify(q, followers.map((f) => f.user_id), 'published', bp.user_id, id);
  await q.run('UPDATE blueprints SET announced=1 WHERE id=?', id);
}

async function saveIndex(q: Query, id: number, title: string, description: string, tags: string[]) {
  await q.run('DELETE FROM blueprint_tags WHERE blueprint_id=?', id);
  for (const name of tags) {
    await q.run('INSERT OR IGNORE INTO tags (name) VALUES (?)', name);
    await q.run('INSERT INTO blueprint_tags (blueprint_id, tag_id) SELECT ?, id FROM tags WHERE name=?', id, name);
  }
  await q.run('DELETE FROM blueprints_fts WHERE rowid=?', id);
  await q.run('INSERT INTO blueprints_fts (rowid, title, description, tags) VALUES (?,?,?,?)', id, title, description, tags.join(' '));
}

/** Signals for the admin review queue. They never block a save. */
async function anomalyFlags(q: Query, userId: number, id: number, input: BlueprintInput, hash: string, maxBytes: number) {
  const flags: string[] = [];
  if (Buffer.byteLength(input.content) > maxBytes * 0.8) flags.push('oversized');
  if (!/Node(PosX|Guid)=/.test(input.content)) flags.push('no-nodes');
  if ((input.description?.match(/https?:\/\//g)?.length ?? 0) > 5) flags.push('link-spam');
  // A fork that still matches its source is expected, not a duplicate paste.
  if (await q.get(`SELECT 1 FROM blueprints WHERE content_hash=? AND id!=? AND deleted_at IS NULL
    AND (SELECT forked_from FROM blueprints WHERE id=?) IS NULL AND forked_from IS NOT ?`, hash, id, id, id)) flags.push('duplicate');
  const recent = await q.get<{ n: number }>('SELECT COUNT(*) AS n FROM blueprints WHERE user_id=? AND created_at>?',
    userId, Date.now() - 600_000);
  if ((recent?.n ?? 0) > 10) flags.push('fast-posting');
  return flags.join(',');
}

/** `images` are files already in the media folder; `](image:2)` in the description shows the second one. */
export async function createBlueprint(db: Db, user: User, input: BlueprintInput, maxBytes: number, images: string[] = []) {
  const title = validate(input, user, maxBytes);
  const tags = parseTags(input.tags ?? '');
  const hash = sha256(input.content);
  const lifetime = EXPIRATIONS[input.expiration ?? 'never'] ?? null;
  return db.tx(async (q) => {
    const projectId = await ownedProject(q, user.id, input.project_id);
    const now = Date.now();
    const slug = newSlug();
    const { id } = await q.run(
      `INSERT INTO blueprints (slug, user_id, project_id, title, type, ue_version, class_tag, description,
        visibility, content_hash, expires_at, created_at, updated_at, video_url, replicated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      slug, user.id, projectId, title, detectType(input.content, input.class_tag), input.ue_version, input.class_tag ?? '',
      input.description ?? '', input.visibility, hash, lifetime ? now + lifetime : null, now, now, input.video_url ?? '',
      parseNames(input.replicated ?? ''));
    await q.run('INSERT INTO blueprint_versions (blueprint_id, version, content, user_id, reason, created_at) VALUES (?,1,?,?,?,?)',
      id, input.content, user.id, 'First version', now);
    const ids: number[] = [];
    for (const file of images) {
      ids.push((await q.run('INSERT INTO images (blueprint_id, file, created_at) VALUES (?,?,?)', id, file, now)).id);
    }
    const description = (input.description ?? '').replace(/\]\(image:(\d)\)/g,
      (typed, n) => ids[n - 1] ? `](/blueprint/${slug}/images/${ids[n - 1]})` : typed);
    if (description !== (input.description ?? '')) await q.run('UPDATE blueprints SET description=? WHERE id=?', description, id);
    await saveIndex(q, id, title, description, tags);
    await saveRefs(q, id, input.content);
    await q.run('UPDATE blueprints SET flags=? WHERE id=?', await anomalyFlags(q, user.id, id, input, hash, maxBytes), id);
    await announce(q, id);
    return slug;
  });
}

/**
 * The owner or a collaborator saves. `baseVersion` (and `base_revision`, which also covers changes to
 * title, tags and the like) is what the editor started from; a stale save is rejected, never overwritten.
 */
export async function updateBlueprint(db: Db, user: User, slug: string, baseVersion: number, input: BlueprintInput, maxBytes: number) {
  const seen = await getBlueprint(db, slug, user);
  if (!seen.canEdit) throw forbidden();
  // Only the owner decides who sees it and where it is filed.
  if (!seen.isOwner) input = { ...input, visibility: seen.visibility, project_id: undefined };
  const title = validate(input, user, maxBytes);
  const tags = parseTags(input.tags ?? '');
  const hash = sha256(input.content);
  await db.tx(async (q) => {
    const bp = await q.get('SELECT * FROM blueprints WHERE slug=? AND deleted_at IS NULL', slug);
    if (!bp) throw notFound();
    if (bp.user_id !== user.id && !await q.get('SELECT 1 FROM collaborators WHERE blueprint_id=? AND user_id=?', bp.id, user.id)) {
      throw forbidden();
    }
    if (bp.current_version !== baseVersion || (input.base_revision && bp.revision !== input.base_revision)) {
      throw new VersionConflict(bp.current_version, bp.revision);
    }
    const projectId = input.project_id ? await ownedProject(q, bp.user_id, input.project_id) : bp.project_id;
    const now = Date.now();
    let version = bp.current_version;
    if (bp.content_hash !== hash) {
      version++;
      await q.run('INSERT INTO blueprint_versions (blueprint_id, version, content, user_id, reason, created_at) VALUES (?,?,?,?,?,?)',
        bp.id, version, input.content, user.id, (input.reason ?? '').slice(0, 200), now);
    }
    await q.run(
      `UPDATE blueprints SET title=?, type=?, ue_version=?, class_tag=?, description=?, visibility=?, project_id=?,
       current_version=?, content_hash=?, updated_at=?, video_url=?, replicated=?, revision=revision+1 WHERE id=?`,
      title, detectType(input.content, input.class_tag), input.ue_version, input.class_tag ?? '', input.description ?? '',
      input.visibility, projectId, version, hash, now, input.video_url ?? '',
      parseNames(input.replicated ?? ''), bp.id);
    await saveIndex(q, bp.id, title, input.description ?? '', tags);
    await saveRefs(q, bp.id, input.content);
    await q.run('UPDATE blueprints SET flags=? WHERE id=?', await anomalyFlags(q, bp.user_id, bp.id, input, hash, maxBytes), bp.id);
    await announce(q, bp.id);
    if (version !== bp.current_version) await notify(q, await team(q, bp.id), 'edited', user.id, bp.id);
  });
}

/** A copy under the forker's account. It never becomes more visible than its source. */
export async function forkBlueprint(db: Db, user: User, slug: string) {
  const source = await getBlueprint(db, slug, user);
  const visibility = VISIBILITIES[source.effective_rank];
  if (user.is_guest && visibility === 'private') throw new AppError('Create an account to fork a private blueprint.', 403);
  return db.tx(async (q) => {
    const projectId = await ownedProject(q, user.id);
    const { content } = (await q.get<{ content: string }>(
      'SELECT content FROM blueprint_versions WHERE blueprint_id=? AND version=?', source.id, source.current_version))!;
    const now = Date.now();
    const copy = newSlug();
    const { id } = await q.run(
      `INSERT INTO blueprints (slug, user_id, project_id, title, type, ue_version, class_tag, description,
        visibility, content_hash, created_at, updated_at, video_url, forked_from, replicated, node_links, repnotify, variable_defaults) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      copy, user.id, projectId, source.title, source.type, source.ue_version, source.class_tag, source.description,
      visibility, source.content_hash, now, now, source.video_url, source.id, source.replicated, source.node_links, source.repnotify, source.variable_defaults);
    await q.run('INSERT INTO blueprint_versions (blueprint_id, version, content, user_id, reason, created_at) VALUES (?,1,?,?,?,?)',
      id, content, user.id, `Forked from version ${source.current_version}`, now);
    await saveIndex(q, id, source.title, source.description, source.tags ? source.tags.split(',') : []);
    await saveRefs(q, id, content);
    await announce(q, id);
    await notify(q, [source.user_id], 'fork', user.id, id);
    return copy;
  });
}

/** Returns the blueprint only if `viewer` may see it; otherwise "not found", so private slugs are not confirmed. */
export async function getBlueprint(db: Db, slug: string, viewer?: User): Promise<Row> {
  const bp = await db.get(`${SELECT} WHERE b.slug=?`, slug);
  if (!bp || bp.deleted_at) throw notFound();
  const isOwner = viewer?.id === bp.user_id;
  const isCollaborator = !!viewer && !isOwner
    && !!await db.get('SELECT 1 FROM collaborators WHERE blueprint_id=? AND user_id=?', bp.id, viewer.id);
  const access = { isOwner, isCollaborator, canEdit: isOwner || (isCollaborator && !bp.hidden_at) };
  if (viewer?.role === 'admin') return { ...bp, ...access };
  if (bp.author_banned) throw notFound();
  const expired = bp.expires_at && bp.expires_at <= Date.now();
  if (!isOwner && (bp.hidden_at || expired || (bp.effective_rank === 2 && !isCollaborator))) throw notFound();
  return { ...bp, ...access };
}

/** The blueprint a fork was made from, only for viewers who may open it. */
export async function forkSource(db: Db, bp: Row, viewer?: User) {
  if (!bp.forked_from) return null;
  const source = await db.get<{ slug: string }>('SELECT slug FROM blueprints WHERE id=?', bp.forked_from);
  return source ? getBlueprint(db, source.slug, viewer).catch(() => null) : null;
}

export const getVersion = (db: Db, blueprintId: number, version: number) =>
  db.get<{ content: string; version: number }>(
    'SELECT content, version FROM blueprint_versions WHERE blueprint_id=? AND version=?', blueprintId, version);

export const listVersions = (db: Db, blueprintId: number) => db.all(
  `SELECT v.version, v.reason, v.created_at, u.username AS author FROM blueprint_versions v
   LEFT JOIN users u ON u.id=v.user_id WHERE v.blueprint_id=? ORDER BY v.version DESC`, blueprintId);

export const countView = (db: Db, id: number) => db.run('UPDATE blueprints SET views = views + 1 WHERE id=?', id);

// Who has been counted lately, so pressing Copy again adds nothing. In memory only: a restart forgets it.
const COPY_WINDOW_MS = 24 * 60 * 60_000;
const copiers = new WeakMap<Db, Map<string, number>>();

/** Counts a use of a copy button, once a day per address and never for the owner. Returns the new total. */
export async function countCopy(db: Db, bp: Row, address: string): Promise<number> {
  const seen = copiers.get(db) ?? new Map<string, number>();
  copiers.set(db, seen);
  const key = `${bp.id} ${address}`;
  if (bp.isOwner || (seen.get(key) ?? 0) > Date.now()) return bp.copies;
  // ponytail: forgets everyone when full; an LRU if real traffic ever gets near this.
  if (seen.size >= 100_000) seen.clear();
  seen.set(key, Date.now() + COPY_WINDOW_MS);
  await db.run('UPDATE blueprints SET copies = copies + 1 WHERE id=?', bp.id);
  return bp.copies + 1;
}

export async function deleteBlueprint(db: Db, user: User, slug: string) {
  const r = await db.run('UPDATE blueprints SET deleted_at=? WHERE slug=? AND user_id=? AND deleted_at IS NULL',
    Date.now(), slug, user.id);
  if (!r.changes) throw notFound();
}

export interface SearchFilters {
  q?: string; type?: string; engine?: string; class_tag?: string; tag?: string; author?: string;
  sort?: string; page?: number; has?: string;
}

export async function search(db: Db, filters: SearchFilters, perPage = 20) {
  const where = [LISTABLE];
  const params: SQLInputValue[] = [Date.now()];
  const add = (clause: string, value: SQLInputValue) => { where.push(clause); params.push(value); };

  // Each word is quoted so user input is never read as FTS5 syntax.
  const words = (filters.q ?? '').match(/[\p{L}\p{N}_]+/gu)?.slice(0, 8);
  if (words) add('b.id IN (SELECT rowid FROM blueprints_fts WHERE blueprints_fts MATCH ?)', words.map((w) => `"${w}"*`).join(' '));
  if ((BLUEPRINT_TYPES as readonly string[]).includes(filters.type ?? '')) add('b.type = ?', filters.type!);
  if (filters.engine) add('b.ue_version = ?', filters.engine);
  if (filters.class_tag) add('b.class_tag = ?', filters.class_tag);
  if (filters.tag) add('b.id IN (SELECT bt.blueprint_id FROM blueprint_tags bt JOIN tags t ON t.id=bt.tag_id WHERE t.name=?)', filters.tag.toLowerCase());
  if (filters.author) add('u.username = ?', filters.author);

  if (filters.has === 'stars') where.push('EXISTS (SELECT 1 FROM stars s WHERE s.blueprint_id=b.id)');
  if (filters.has === 'comments') where.push('EXISTS (SELECT 1 FROM comments c WHERE c.blueprint_id=b.id AND c.deleted_at IS NULL)');

  const SORTS: Record<string, string> = { views: 'b.views DESC, b.id DESC', stars: 'stars DESC, b.id DESC', score: 'score DESC, b.id DESC', discussed: 'comments DESC, b.id DESC' };
  const order = SORTS[filters.sort ?? ''] ?? 'b.id DESC';
  const page = Math.min(10_000, Math.max(1, Math.floor(filters.page || 1)));
  const rows = await db.all(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`,
    ...params, perPage + 1, (page - 1) * perPage);
  return { rows: rows.slice(0, perPage), page, hasNext: rows.length > perPage };
}

export interface PortalFilters { q?: string; project?: number; workspace?: number; type?: string; visibility?: string; }

export async function myBlueprints(db: Db, userId: number, filters: PortalFilters = {}) {
  const where = ['b.user_id = ?', 'b.deleted_at IS NULL'];
  const params: SQLInputValue[] = [userId];
  const add = (clause: string, value: SQLInputValue) => { where.push(clause); params.push(value); };
  if (filters.project) add('b.project_id = ?', filters.project);
  if (filters.workspace) add('w.id = ?', filters.workspace);
  if (filters.type) add('b.type = ?', filters.type);
  if (filters.visibility) add('b.visibility = ?', filters.visibility);
  if (filters.q) add('instr(lower(b.title), lower(?)) > 0', filters.q);
  return db.all(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY b.updated_at DESC LIMIT 500`, ...params);
}

export const popularTags = (db: Db, limit = 20) => db.all<{ name: string; n: number }>(
  `SELECT t.name, COUNT(*) AS n FROM blueprint_tags bt JOIN tags t ON t.id=bt.tag_id
   JOIN blueprints b ON b.id=bt.blueprint_id JOIN users u ON u.id=b.user_id
   JOIN projects p ON p.id=b.project_id JOIN workspaces w ON w.id=p.workspace_id
   WHERE ${LISTABLE} GROUP BY t.id ORDER BY n DESC, t.name LIMIT ?`, Date.now(), limit);

export async function report(db: Db, blueprintId: number, userId: number | null, reason: string) {
  const clean = reason.trim().slice(0, 500);
  if (!clean) throw new AppError('Tell us what is wrong.');
  await db.run('INSERT INTO reports (blueprint_id, user_id, reason, created_at) VALUES (?,?,?,?)',
    blueprintId, userId, clean, Date.now());
}

export type BlueprintRow = Row;
