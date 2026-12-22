// Fork, diff, link preview, embed, collaborators, links and images of one blueprint.
import { nodeLinks } from '../functions/nodes.ts';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { countView, forkBlueprint, getBlueprint, getVersion } from '../functions/blueprints.ts';
import {
  addCollaborator, addImage, addLink, getImage, removeCollaborator, removeImage, removeLink,
} from '../functions/extras.ts';
import { diffGraphs } from '../functions/graph.ts';
import { readView } from '../../public/js/viewer/view.js';
import { thumbnail } from '../functions/thumbnail.ts';
import { AppError, notFound } from '../libs/errors.ts';
import { body, checkCsrf, param, query, requireUser, tight, type Ctx } from '../libs/web.ts';

const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

export default function extraRoutes(app: FastifyInstance, { db, config }: Ctx) {
  const thumbnails = new Map<string, Buffer>();

  app.post('/blueprint/:slug/fork', tight(20, '10 minutes'), async (req, reply) => {
    const slug = await forkBlueprint(db, requireUser(req), param(req, 'slug'));
    return reply.redirect(`/blueprint/${slug}`, 303);
  });

  app.get('/blueprint/:slug/diff', async (req, reply) => {
    const bp = await getBlueprint(db, param(req, 'slug'), req.user);
    const q = query(req);
    const to = Number(q.b) || bp.current_version;
    const from = Number(q.a) || Math.max(1, to - 1);
    const [before, after] = [await getVersion(db, bp.id, from), await getVersion(db, bp.id, to)];
    if (!before || !after) throw notFound();
    return reply.page('pages/diff', {
      title: `Changes in ${bp.title}`, bp, from, to, changes: diffGraphs(before.content, after.content),
    });
  });

  // Link previews are fetched signed out, so private blueprints have none.
  app.get('/blueprint/:slug/thumb.png', tight(60, '1 minute'), async (req, reply) => {
    const bp = await getBlueprint(db, param(req, 'slug'));
    const key = `${bp.slug}:${bp.current_version}`;
    let image = thumbnails.get(key);
    if (!image) {
      image = thumbnail((await getVersion(db, bp.id, bp.current_version))!.content);
      if (thumbnails.size >= 100) thumbnails.delete(thumbnails.keys().next().value!);
      thumbnails.set(key, image);
    }
    return reply.type('image/png').header('Cache-Control', 'public, max-age=300').send(image);
  });

  app.get('/embed/:slug', async (req, reply) => {
    const bp = await getBlueprint(db, param(req, 'slug'));
    await countView(db, bp.id);
    return reply.page('pages/embed', { title: bp.title, bp, start: readView(query(req)), nodeLinks: await nodeLinks(db, bp), version: await getVersion(db, bp.id, bp.current_version) });
  });

  const visible = (slug: string, user?: Parameters<typeof getBlueprint>[2]) => getBlueprint(db, slug, user);
  const done = (slug: string, anchor: string) => `/blueprint/${slug}${anchor}`;

  app.post('/blueprint/:slug/collaborators', tight(20, '10 minutes'), async (req, reply) => {
    const user = requireUser(req);
    const bp = await visible(param(req, 'slug'), user);
    await addCollaborator(db, user, bp, body(req).username ?? '');
    return reply.redirect(done(bp.slug, '#people'), 303);
  });
  app.post('/blueprint/:slug/collaborators/:id/delete', tight(30, '10 minutes'), async (req, reply) => {
    const user = requireUser(req);
    const bp = await visible(param(req, 'slug'), user);
    await removeCollaborator(db, user, bp, Number(param(req, 'id')));
    // Someone who just left may no longer be allowed to see the page.
    return reply.redirect(bp.isOwner ? done(bp.slug, '#people') : '/portal/library?tab=shared', 303);
  });

  app.post('/blueprint/:slug/links', tight(20, '10 minutes'), async (req, reply) => {
    const user = requireUser(req);
    const bp = await visible(param(req, 'slug'), user);
    await addLink(db, user, bp, body(req).target ?? '');
    return reply.redirect(done(bp.slug, '#related'), 303);
  });
  app.post('/blueprint/:slug/links/:id/delete', tight(30, '10 minutes'), async (req, reply) => {
    const bp = await visible(param(req, 'slug'), requireUser(req));
    await removeLink(db, bp, Number(param(req, 'id')));
    return reply.redirect(done(bp.slug, '#related'), 303);
  });

  app.post('/blueprint/:slug/images', { config: { multipart: true, rateLimit: { max: 10, timeWindow: '10 minutes' } } },
    async (req, reply) => {
      const user = requireUser(req);
      const bp = await visible(param(req, 'slug'), user);
      if (user.is_guest) throw new AppError('Create an account to add images.', 403);
      const file = await req.file();
      if (!file) throw new AppError('Choose an image.');
      checkCsrf(req, (file.fields._csrf as { value?: string } | undefined)?.value);
      await addImage(db, config, bp, await file.toBuffer());
      return reply.redirect(done(bp.slug, '#media'), 303);
    });

  app.get('/blueprint/:slug/images/:id', async (req, reply) => {
    const bp = await visible(param(req, 'slug'), req.user);
    const { file } = await getImage(db, bp.id, Number(param(req, 'id')));
    return reply.type(TYPES[file.split('.').pop()!]).header('Cache-Control', 'private, max-age=3600')
      .send(createReadStream(join(config.mediaDir, file)));
  });
  app.post('/blueprint/:slug/images/:id/delete', tight(30, '10 minutes'), async (req, reply) => {
    const bp = await visible(param(req, 'slug'), requireUser(req));
    await removeImage(db, config, bp, Number(param(req, 'id')));
    return reply.redirect(done(bp.slug, '#media'), 303);
  });
}
