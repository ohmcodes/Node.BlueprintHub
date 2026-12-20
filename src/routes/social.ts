import type { FastifyInstance, FastifyReply } from 'fastify';
import { getBlueprint } from '../functions/blueprints.ts';
import {
  addComment, createCategory, deleteCategory, deleteComment, library, listCategories, listFollows,
  markAllRead, notifications, setFavorite, setFollow, setForkCategory, setVote, star, unstar, type LibraryTab,
} from '../functions/social.ts';
import { body, param, query, requireUser, safeNext, tight, type Ctx } from '../libs/web.ts';

export default function socialRoutes(app: FastifyInstance, { db }: Ctx) {
  const back = (reply: FastifyReply, slug: string, anchor = '') => reply.redirect(`/blueprint/${slug}${anchor}`, 303);

  app.post('/blueprint/:slug/star', tight(60, '10 minutes'), async (req, reply) => {
    const user = requireUser(req);
    const bp = await getBlueprint(db, param(req, 'slug'), user);
    const b = body(req);
    if (b.action === 'remove') await unstar(db, user, bp.id);
    else await star(db, user, bp, Number(b.category_id) || undefined);
    return back(reply, bp.slug);
  });

  app.post('/blueprint/:slug/favorite', tight(60, '10 minutes'), async (req, reply) => {
    const user = requireUser(req);
    const bp = await getBlueprint(db, param(req, 'slug'), user);
    await setFavorite(db, user, bp, body(req).action !== 'remove');
    return back(reply, bp.slug);
  });

  app.post('/blueprint/:slug/vote', tight(60, '10 minutes'), async (req, reply) => {
    const user = requireUser(req);
    const bp = await getBlueprint(db, param(req, 'slug'), user);
    await setVote(db, user, bp, Number(body(req).value ?? NaN));
    return back(reply, bp.slug);
  });

  app.post('/blueprint/:slug/fork-category', tight(60, '10 minutes'), async (req, reply) => {
    const user = requireUser(req);
    const bp = await getBlueprint(db, param(req, 'slug'), user);
    await setForkCategory(db, user, bp, Number(body(req).category_id) || undefined);
    return back(reply, bp.slug);
  });

  app.post('/blueprint/:slug/comments', tight(10, '10 minutes'), async (req, reply) => {
    const user = requireUser(req);
    const bp = await getBlueprint(db, param(req, 'slug'), user);
    const id = await addComment(db, user, bp, body(req).body ?? '');
    return back(reply, bp.slug, `#comment-${id}`);
  });

  app.post('/blueprint/:slug/comments/:id/delete', tight(30, '10 minutes'), async (req, reply) => {
    const user = requireUser(req);
    const bp = await getBlueprint(db, param(req, 'slug'), user);
    await deleteComment(db, user, bp, Number(param(req, 'id')));
    return back(reply, bp.slug, '#comments');
  });

  app.get('/portal/library', async (req, reply) => {
    if (!req.user) return reply.redirect('/login?next=/portal/library', 303);
    const q = query(req);
    const tab: LibraryTab = q.tab === 'favorites' || q.tab === 'forks' || q.tab === 'shared' ? q.tab : 'stars';
    const category = Number(q.category) || undefined;
    return reply.page('portal/library', {
      title: 'My library', tab, category,
      rows: await library(db, req.user, tab, category),
      categories: await listCategories(db, req.user.id),
      follows: await listFollows(db, req.user.id),
    });
  });

  app.post('/portal/categories', tight(20, '10 minutes'), async (req, reply) => {
    await createCategory(db, requireUser(req), body(req).name ?? '');
    return reply.redirect('/portal/library', 303);
  });
  app.post('/portal/categories/:id/delete', tight(20, '10 minutes'), async (req, reply) => {
    await deleteCategory(db, requireUser(req), Number(param(req, 'id')));
    return reply.redirect('/portal/library', 303);
  });

  app.post('/follow', tight(30, '10 minutes'), async (req, reply) => {
    const b = body(req);
    await setFollow(db, requireUser(req), b.kind ?? '', b.name ?? '', b.on === '1');
    return reply.redirect(safeNext(b.next, '/portal/library'), 303);
  });

  app.get('/notifications', async (req, reply) => {
    if (!req.user) return reply.redirect('/login?next=/notifications', 303);
    return reply.page('pages/notifications', { title: 'Notifications', items: await notifications(db, req.user) });
  });
  app.post('/notifications/read', tight(30, '10 minutes'), async (req, reply) => {
    await markAllRead(db, requireUser(req).id);
    return reply.redirect('/notifications', 303);
  });
}
