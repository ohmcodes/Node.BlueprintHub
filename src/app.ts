import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import cookie from '@fastify/cookie';
import formbody from '@fastify/formbody';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { Eta } from 'eta';
import Fastify from 'fastify';
import type { Config } from './config.ts';
import { analyseOldBlueprints, VersionConflict } from './functions/blueprints.ts';
import { keyActor } from './functions/api-keys.ts';
import { apiService } from './functions/api.ts';
import { sessionUser } from './functions/sessions.ts';
import { unreadCount } from './functions/social.ts';
import * as constants from './functions/constants.ts';
import type { Db } from './libs/db.ts';
import { hmac, token } from './libs/crypto.ts';
import { AppError } from './libs/errors.ts';
import { MAX_IMAGE_BYTES } from './libs/images.ts';
import { body, checkCsrf, cookieOptions, type Ctx } from './libs/web.ts';
import adminRoutes from './routes/admin.ts';
import apiRoutes from './routes/api.ts';
import mcpRoutes from './routes/mcp.ts';
import authRoutes from './routes/auth.ts';
import blueprintRoutes from './routes/blueprints.ts';
import collectionRoutes from './routes/collections.ts';
import extraRoutes from './routes/extras.ts';
import portalRoutes from './routes/portal.ts';
import { devReload } from './libs/dev-reload.ts';
import publicRoutes from './routes/public.ts';
import socialRoutes from './routes/social.ts';

const root = resolve(import.meta.dirname, '..');

const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", // pages and the graph viewer set style attributes
  "img-src 'self' data: blob: https:", "font-src 'self' data:", "object-src 'none'", "base-uri 'none'",
  "form-action 'self' https://accounts.google.com", "frame-ancestors 'self'",
].join('; ');

export async function buildApp(config: Config, db: Db, options: { logger?: boolean } = {}) {
  const app = Fastify({
    logger: options.logger ? { level: 'warn' } : false,
    trustProxy: config.trustProxy,
    // URL encoding can triple the size of a paste.
    bodyLimit: config.maxPasteBytes * 3 + 200_000,
  });
  const ctx: Ctx = { config, db };
  const eta = new Eta({ views: join(root, 'screens'), cache: config.production });
  mkdirSync(config.uploadDir, { recursive: true });
  mkdirSync(config.mediaDir, { recursive: true });
  await analyseOldBlueprints(db);

  await app.register(cookie);
  await app.register(formbody, { bodyLimit: config.maxPasteBytes * 3 + 200_000 });
  await app.register(multipart, { limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 5 } });
  if (config.rateLimit) {
    await app.register(rateLimit, {
      max: 300,
      timeWindow: '1 minute',
      // One page loads many static files, so they do not count.
      allowList: (req) => req.url.startsWith('/static/') || req.url.startsWith('/uploads/'),
      errorResponseBuilder: (_req, limit) => new AppError(`Too many requests. Try again in ${limit.after}.`, 429),
    });
  }
  await app.register(fastifyStatic, { root: join(root, 'public'), prefix: '/static/' });
  await app.register(fastifyStatic, { root: config.uploadDir, prefix: '/uploads/', decorateReply: false });

  app.decorateRequest('user', undefined);
  app.decorateRequest('csrf', '');
  app.decorateRequest('sid', '');
  app.decorateRequest('unread', 0);
  app.decorateRequest('actor', undefined);

  app.decorateReply('page', function (view: string, data: Record<string, unknown> = {}, status = 200) {
    const req = this.request;
    const path = req.url.split('?')[0];
    const html = eta.render(view, {
      ...data,
      // The card a pasted link shows. Generic on purpose: a page's own title could name something private.
      og: data.og ?? {
        title: 'BlueprintHub: Unreal Engine graphs, readable in the browser',
        description: 'Copy nodes in the editor, paste them here, and send one link.',
        url: config.baseUrl + path,
        image: `${config.baseUrl}/static/img/og.png`,
      },
      user: req.user,
      csrf: req.csrf,
      unread: req.unread,
      path,
      config,
      constants,
      date: (ms: number) => new Date(ms).toISOString().slice(0, 10),
    });
    return this.code(status).type('text/html; charset=utf-8').send(html);
  });

  // Programs sign in with a key, never a cookie, so these paths need no anti-forgery token.
  const isApi = (url: string) => /^\/(api\/|mcp($|\?))/.test(url);

  app.addHook('preHandler', async (req, reply) => {
    if (isApi(req.url)) {
      req.actor = await keyActor(db, req.headers.authorization);
      return;
    }
    // Embeds sit in other people's pages: no cookies, and always the signed-out view.
    if (req.url.startsWith('/static/') || req.url.startsWith('/uploads/') || req.url.startsWith('/embed/') || req.url.startsWith('/dev/')) return;
    req.sid = req.cookies.bh_s ?? '';
    req.user = req.sid ? await sessionUser(db, req.sid) : undefined;
    let visitor = req.cookies.bh_v;
    if (!visitor) {
      visitor = token();
      reply.setCookie('bh_v', visitor, cookieOptions(config, 365 * 86_400_000));
    }
    req.csrf = hmac(config.secret, `${visitor}|${req.sid}`);
    if (req.user && req.method === 'GET') req.unread = await unreadCount(db, req.user.id);
    if (req.method !== 'POST') return;
    if (!req.isMultipart()) checkCsrf(req, body(req)._csrf);
    // Multipart bodies are not parsed yet, so only routes that declare it (and check the token) accept them.
    else if (!req.routeOptions.config.multipart) throw new AppError('Unsupported form type.', 415);
  });

  app.addHook('onSend', async (req, reply) => {
    reply.header('Content-Security-Policy', req.url.startsWith('/embed/')
      ? CSP.replace("frame-ancestors 'self'", 'frame-ancestors *') : CSP);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  });

  app.setErrorHandler((error: Error & { statusCode?: number }, req, reply) => {
    const status = error instanceof AppError ? error.status : error.statusCode ?? 500;
    if (status >= 500) console.error(error);
    const message = status >= 500 ? 'Something went wrong.' : error.message;
    if (isApi(req.url)) {
      if (status === 401) reply.header('WWW-Authenticate', 'Bearer');
      return reply.code(status).send({
        error: message, ...(error instanceof VersionConflict && { current_version: error.currentVersion }),
      });
    }
    req.csrf ??= '';
    return reply.page('pages/error', { title: 'Error', message, status }, status);
  });
  app.setNotFoundHandler((req, reply) => (isApi(req.url) ? reply.code(404).send({ error: 'Not found' })
    : reply.page('pages/error', { title: 'Not found', message: 'Page not found.', status: 404 }, 404)));

  if (!config.production) devReload(app, root);
  publicRoutes(app, ctx);
  authRoutes(app, ctx);
  blueprintRoutes(app, ctx);
  portalRoutes(app, ctx);
  socialRoutes(app, ctx);
  collectionRoutes(app, ctx);
  extraRoutes(app, ctx);
  adminRoutes(app, ctx);
  // One service, so REST and MCP share their rules and their write limit.
  const api = apiService(db, config);
  apiRoutes(app, ctx, api);
  mcpRoutes(app, ctx, api);
  return app;
}
