import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { CONTROLS, EDITING } from '../../public/js/viewer/ui.js';
import { popularTags, search } from '../functions/blueprints.ts';
import { saveMessage } from '../functions/messages.ts';
import { metricsText } from '../functions/metrics.ts';
import { isFollowing } from '../functions/social.ts';
import { safeEqual } from '../libs/crypto.ts';
import { AppError, notFound } from '../libs/errors.ts';
import { renderMarkdown } from '../libs/markdown.ts';
import { body, query, tight, type Ctx } from '../libs/web.ts';

const changelogPath = resolve(import.meta.dirname, '../../CHANGELOG.md');

/** The two newest "## " sections of CHANGELOG.md, so the landing page never needs editing. */
async function latestChanges() {
  const text = await readFile(changelogPath, 'utf8').catch(() => '');
  return renderMarkdown(text.split(/^(?=## )/m).filter((s) => s.startsWith('## ')).slice(0, 2).join(''));
}

export function filtersFrom(req: FastifyRequest) {
  const q = query(req);
  const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 100) : '');
  return {
    q: text(q.q), type: text(q.type), engine: text(q.engine), class_tag: text(q.class_tag),
    tag: text(q.tag), author: text(q.author), sort: text(q.sort), has: text(q.has), page: Number(q.page) || 1,
  };
}

export default function publicRoutes(app: FastifyInstance, { db, config }: Ctx) {
  app.get('/', async (req, reply) => reply.page('pages/home', {
    title: 'Share Unreal Engine graphs',
    deleted: query(req).deleted === '1' && !req.user,
    latest: await search(db, {}, 10),
    starred: await search(db, { has: 'stars', sort: 'stars' }, 4),
    discussed: await search(db, { has: 'comments', sort: 'discussed' }, 4),
    tags: await popularTags(db),
    changelog: await latestChanges(),
  }));

  app.get('/search', async (req, reply) => {
    const filters = filtersFrom(req);
    const params = new URLSearchParams(Object.entries(filters).filter(([k, v]) => v && k !== 'page') as [string, string][]);
    return reply.page('pages/search', {
      title: 'Search', filters, results: await search(db, filters), tags: await popularTags(db), params: params.toString(),
      canFollow: !!filters.tag && !!req.user && !req.user.is_guest,
      following: filters.tag && req.user ? await isFollowing(db, req.user.id, 'tag', filters.tag.toLowerCase()) : false,
    });
  });

  app.get('/how-to', (_req, reply) => reply.page('pages/how-to', { title: 'How to', controls: CONTROLS, editing: EDITING }));
  app.get('/terms', (_req, reply) => reply.page('pages/terms', { title: 'Terms of service' }));
  app.get('/privacy', (_req, reply) => reply.page('pages/privacy', { title: 'Privacy policy' }));
  app.get('/healthz', async () => ({ ok: true }));
  app.get('/metrics', async (req, reply) => {
    if (!config.metricsToken) throw notFound();
    if (!safeEqual(req.headers.authorization ?? '', `Bearer ${config.metricsToken}`)) throw new AppError('Missing or wrong token.', 401);
    return reply.type('text/plain; version=0.0.4; charset=utf-8').send(await metricsText(db, config));
  });

  // Feedback lives in the project's GitHub issues (.github/ISSUE_TEMPLATE/feedback.yml).
  app.get('/feedback', (_req, reply) => reply.redirect(config.feedbackUrl));

  const contact = { title: 'Contact us', values: {} };
  app.get('/contact', (_req, reply) => reply.page('pages/message', contact));
  app.post('/contact', tight(5, '10 minutes'), async (req, reply) => {
    const b = body(req);
    try {
      // Hidden "website" field: people leave it empty, form bots fill it in.
      if (!b.website) await saveMessage(db, b.name ?? '', b.email ?? '', b.message ?? '');
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return reply.page('pages/message', { ...contact, values: b, error: error.message }, error.status);
    }
    return reply.page('pages/message', { ...contact, sent: true });
  });
}
