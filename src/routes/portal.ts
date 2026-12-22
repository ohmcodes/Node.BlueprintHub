import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { deleteAccount, exportData } from '../functions/account.ts';
import { createApiKey, listApiKeys, revokeApiKey } from '../functions/api-keys.ts';
import { myBlueprints, search } from '../functions/blueprints.ts';
import { getUserByName, ICON_COLORS, updateProfile, updateTheme } from '../functions/users.ts';
import {
  createProject, createWorkspace, deleteProject, deleteWorkspace, listWorkspaces, updateProject, updateWorkspace,
} from '../functions/workspaces.ts';
import { slug } from '../libs/crypto.ts';
import { AppError, notFound } from '../libs/errors.ts';
import { imageType } from '../libs/images.ts';
import { publicCollections } from '../functions/collections.ts';
import { isFollowing } from '../functions/social.ts';
import { body, checkCsrf, param, query, requireUser, tight, type Ctx } from '../libs/web.ts';

export default function portalRoutes(app: FastifyInstance, { db, config }: Ctx) {
  app.get('/portal', async (req, reply) => {
    if (!req.user) return reply.redirect('/login?next=/portal', 303);
    const q = query(req);
    const filters = {
      q: q.q?.slice(0, 100), type: q.type, visibility: q.visibility,
      project: Number(q.project) || undefined, workspace: Number(q.workspace) || undefined,
    };
    return reply.page('portal/index', {
      title: 'My portal', filters,
      blueprints: await myBlueprints(db, req.user.id, filters),
      workspaces: await listWorkspaces(db, req.user.id),
    });
  });

  const back = '/portal';
  app.post('/portal/workspaces', tight(30, '10 minutes'), async (req, reply) => {
    const b = body(req);
    await createWorkspace(db, requireUser(req).id, b.name ?? '', b.visibility ?? 'public');
    return reply.redirect(back, 303);
  });
  app.post('/portal/workspaces/:id', async (req, reply) => {
    const user = requireUser(req);
    const id = Number(param(req, 'id'));
    const b = body(req);
    if (b.action === 'delete') await deleteWorkspace(db, user.id, id);
    else await updateWorkspace(db, user.id, id, b.name ?? '', b.visibility ?? 'public');
    return reply.redirect(back, 303);
  });
  app.post('/portal/projects', tight(30, '10 minutes'), async (req, reply) => {
    const b = body(req);
    await createProject(db, requireUser(req).id, Number(b.workspace_id), b.name ?? '', b.visibility ?? 'public');
    return reply.redirect(back, 303);
  });
  app.post('/portal/projects/:id', async (req, reply) => {
    const user = requireUser(req);
    const id = Number(param(req, 'id'));
    const b = body(req);
    if (b.action === 'delete') await deleteProject(db, user.id, id);
    else await updateProject(db, user.id, id, b.name ?? '', b.visibility ?? 'public');
    return reply.redirect(back, 303);
  });

  const settings = async (req: FastifyRequest, reply: FastifyReply, data: Record<string, unknown> = {}) =>
    reply.page('portal/settings', {
      title: 'Settings', iconColors: ICON_COLORS, apiKeys: await listApiKeys(db, req.user!.id), ...data,
    });

  app.get('/portal/settings', (req, reply) => {
    if (!req.user) return reply.redirect('/login?next=/portal/settings', 303);
    return settings(req, reply, { saved: query(req).saved === '1' });
  });

  // No redirect: the key is shown on this one response and only its hash is kept.
  app.post('/portal/api-keys', tight(10, '10 minutes'), async (req, reply) => {
    const b = body(req);
    const newKey = await createApiKey(db, requireUser(req), b.name ?? '', b.can_write === '1');
    reply.header('Cache-Control', 'no-store');
    return settings(req, reply, { newKey });
  });
  app.post('/portal/api-keys/:id/delete', tight(30, '10 minutes'), async (req, reply) => {
    await revokeApiKey(db, requireUser(req).id, Number(param(req, 'id')));
    return reply.redirect('/portal/settings#api-keys', 303);
  });

  app.post('/portal/profile', async (req, reply) => {
    await updateProfile(db, requireUser(req).id, body(req).bio ?? '');
    return reply.redirect('/portal/settings?saved=1', 303);
  });

  app.post('/portal/theme', tight(60, '1 minute'), async (req, reply) => {
    const b = body(req);
    await updateTheme(db, requireUser(req).id, b.mode ?? '', b.accent ?? '', b.icon ?? '');
    return reply.code(204).send();
  });

  app.post('/portal/avatar', { config: { multipart: true, rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const user = requireUser(req);
    if (user.is_guest) throw new AppError('Create an account to set an avatar.', 403);
    const file = await req.file();
    if (!file) throw new AppError('Choose an image.');
    checkCsrf(req, (file.fields._csrf as { value?: string } | undefined)?.value);
    const data = await file.toBuffer();
    const type = imageType(data);
    if (!type) throw new AppError('Use a PNG, JPEG or WebP image up to 1 MB.');
    const name = `${slug(20)}.${type}`;
    await writeFile(join(config.uploadDir, name), data);
    // The previous file becomes an orphan and is removed by admin cleanup.
    await db.run('UPDATE users SET avatar=? WHERE id=?', name, user.id);
    return reply.redirect('/portal/settings?saved=1', 303);
  });

  app.get('/portal/export', tight(5, '10 minutes'), async (req, reply) => {
    const data = await exportData(db, config, requireUser(req));
    return reply.header('Content-Disposition', 'attachment; filename="blueprinthub-my-data.json"')
      .header('Cache-Control', 'no-store').type('application/json; charset=utf-8').send(JSON.stringify(data, null, 2));
  });

  app.post('/portal/delete-account', tight(5, '10 minutes'), async (req, reply) => {
    const b = body(req);
    await deleteAccount(db, config, requireUser(req), b.confirm ?? '', b.password ?? '');
    reply.clearCookie('bh_s', { path: '/' });
    return reply.redirect('/?deleted=1', 303);
  });

  app.get('/u/:username', async (req, reply) => {
    const profile = await getUserByName(db, param(req, 'username'));
    if (!profile || profile.banned_at) throw notFound();
    return reply.page('pages/profile', {
      title: profile.username,
      profile: { username: profile.username, bio: profile.bio, avatar: profile.avatar, created_at: profile.created_at },
      results: await search(db, { author: profile.username, page: Number(query(req).page) || 1 }),
      collections: await publicCollections(db, profile.id),
      canFollow: !!req.user && !req.user.is_guest && req.user.id !== profile.id && !profile.is_guest,
      following: req.user ? await isFollowing(db, req.user.id, 'author', profile.username) : false,
    });
  });
}
