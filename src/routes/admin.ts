import { createReadStream } from 'node:fs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import QRCode from 'qrcode';
import * as admin from '../functions/admin.ts';
import { backupPath, createBackup, listBackups, restoreBackup } from '../functions/backup.ts';
import { confirmEnrolment, pendingSecret, startEnrolment } from '../functions/two-factor.ts';
import type { User } from '../functions/users.ts';
import { safeEqual, verifyPassword } from '../libs/crypto.ts';
import { failureLimiter } from '../libs/limiter.ts';
import { otpauthUri } from '../libs/totp.ts';
import { AppError, notFound } from '../libs/errors.ts';
import { body, param, query, signIn, tight, type Ctx } from '../libs/web.ts';

export default function adminRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, config } = ctx;
  const failures = failureLimiter();

  // Outside the guard: this is how an account becomes a maintainer. It exists only while ADMIN_KEY is set.
  const setup = (reply: FastifyReply, data: Record<string, unknown> = {}, status = 200) =>
    reply.page('pages/admin-setup', { title: 'Maintainer setup', ...data }, status);
  const candidate = (req: FastifyRequest) => {
    if (!config.adminKey) throw notFound();
    return req.user && !req.user.is_guest ? req.user : undefined;
  };
  /** Runs one step, counting failures per account so the key and codes cannot be guessed. */
  async function step(user: User, work: () => Promise<unknown>) {
    const key = `setup:${user.id}`;
    if (config.rateLimit) failures.check(key);
    try {
      await work();
    } catch (error) {
      failures.fail(key);
      throw error;
    }
    failures.reset(key);
  }
  async function scan(user: User, error?: string) {
    const secret = await pendingSecret(db, user.id);
    if (!secret) return { error };
    const uri = otpauthUri(secret, user.username, 'BlueprintHub');
    return { error, secret, uri, qr: await QRCode.toString(uri, { type: 'svg', margin: 2 }) };
  }

  app.get('/admin/setup', async (req, reply) => {
    const user = candidate(req);
    if (!user) return reply.redirect('/login?next=/admin/setup', 303);
    return setup(reply, { enrolled: Boolean(user.totp_secret) });
  });
  app.post('/admin/setup', tight(5, '10 minutes'), async (req, reply) => {
    const user = candidate(req);
    if (!user) return reply.redirect('/login?next=/admin/setup', 303);
    try {
      await step(user, async () => {
        if (!safeEqual(body(req).key ?? '', config.adminKey)) throw new AppError('Wrong admin key.', 403);
        await startEnrolment(db, user.id);
      });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return setup(reply, { error: error.message }, error.status);
    }
    return setup(reply, await scan(user));
  });
  app.post('/admin/setup/confirm', tight(10, '10 minutes'), async (req, reply) => {
    const user = candidate(req);
    if (!user) return reply.redirect('/login?next=/admin/setup', 303);
    try {
      await step(user, () => confirmEnrolment(db, user.id, body(req).code ?? ''));
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return setup(reply, await scan(user, error.message), error.status);
    }
    await admin.log(db, user, '2fa:enrol', user.username);
    // Every older session was signed in with one factor, so they all end here.
    await signIn(ctx, req, reply, user.id);
    return reply.redirect('/admin', 303);
  });

  // A scoped plugin, so the guard covers every route registered inside it and nothing else.
  app.register(async (scope) => {
    scope.addHook('preHandler', async (req) => {
      if (req.user?.role !== 'admin') throw notFound();
    });
    const show = (reply: FastifyReply, tab: string, data: Record<string, unknown>, status = 200) =>
      reply.page(`admin/${tab}`, { title: 'Admin', tab, ...data }, status);

    scope.get('/admin', async (_req, reply) => show(reply, 'index', { stats: await admin.overview(db) }));

    scope.get('/admin/users', async (req, reply) => {
      const term = (query(req).q ?? '').slice(0, 100);
      return show(reply, 'users', { term, users: await admin.searchUsers(db, term) });
    });
    scope.post('/admin/users/:id', async (req, reply) => {
      const b = body(req);
      await admin.setBan(db, req.user!, Number(param(req, 'id')), b.action === 'ban', b.reason ?? '');
      return reply.redirect('/admin/users', 303);
    });

    scope.get('/admin/review', async (_req, reply) => show(reply, 'review', await admin.reviewQueue(db)));
    scope.post('/admin/blueprints/:slug', async (req, reply) => {
      await admin.moderate(db, req.user!, param(req, 'slug'), body(req).action ?? '');
      return reply.redirect('/admin/review', 303);
    });

    scope.get('/admin/cleanup', async (req, reply) =>
      show(reply, 'cleanup', { counts: await admin.cleanupPreview(db, config), done: query(req).done }));
    scope.post('/admin/cleanup', async (req, reply) => {
      const b = body(req);
      const names = Object.keys(b).filter((k) => k.startsWith('do_')).map((k) => k.slice(3));
      if (!b.confirm) throw new AppError('Tick the confirmation box first. Cleanup cannot be undone.');
      const done = await admin.cleanup(db, config, req.user!, names);
      return reply.redirect(`/admin/cleanup?done=${encodeURIComponent(done.join(', ') || 'nothing')}`, 303);
    });

    scope.get('/admin/backup', async (_req, reply) => show(reply, 'backup', { backups: await listBackups(config) }));
    scope.post('/admin/backup', tight(5, '1 minute'), async (req, reply) => {
      await admin.log(db, req.user!, 'backup:create', await createBackup(db, config));
      return reply.redirect('/admin/backup', 303);
    });
    scope.post('/admin/backup/download', tight(5, '1 minute'), async (req, reply) => {
      const b = body(req);
      const path = backupPath(config, b.name ?? '');
      if (!path || !(await listBackups(config)).some((x) => x.name === b.name)) throw notFound();
      // The snapshot holds password hashes and emails: an open session alone is not enough.
      if (!await verifyPassword(b.password ?? '', req.user!.password_hash)) {
        return show(reply, 'backup', { backups: await listBackups(config), error: 'Wrong password.' }, 403);
      }
      await admin.log(db, req.user!, 'backup:download', b.name);
      reply.header('Content-Disposition', `attachment; filename="${b.name}"`);
      return reply.type('application/octet-stream').send(createReadStream(path));
    });
    scope.post('/admin/backup/restore', tight(3, '1 minute'), async (req, reply) => {
      const b = body(req);
      const failed = async (error: string, status: number) =>
        show(reply, 'backup', { backups: await listBackups(config), error }, status);
      if (!(await listBackups(config)).some((x) => x.name === b.name)) throw notFound();
      if (!await verifyPassword(b.password ?? '', req.user!.password_hash)) return failed('Wrong password.', 403);
      if (b.confirm !== '1') return failed('Tick the box to confirm the restore.', 400);
      let kept: string;
      try {
        kept = await restoreBackup(db, config, b.name!);
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        return failed(error.message, error.status);
      }
      // The administrator may have another id, or none, in the restored data.
      const actor = await db.get<User>("SELECT * FROM users WHERE username=? AND role='admin'", req.user!.username);
      if (actor) await admin.log(db, actor, 'backup:restore', `${b.name}, replaced data kept as ${kept}`);
      console.log(`Database restored from ${b.name} by ${req.user!.username}; previous data kept as ${kept}`);
      return reply.redirect('/login', 303);
    });
    scope.post('/admin/export', tight(5, '1 minute'), async (req, reply) => {
      await admin.log(db, req.user!, 'export:json');
      reply.header('Content-Disposition', 'attachment; filename="blueprinthub-export.json"');
      return admin.exportJson(db);
    });

    scope.get('/admin/messages', async (_req, reply) => show(reply, 'messages', { messages: await admin.inbox(db) }));
    scope.post('/admin/messages/:id', async (req, reply) => {
      await admin.closeMessage(db, req.user!, Number(param(req, 'id')));
      return reply.redirect('/admin/messages', 303);
    });

    scope.get('/admin/log', async (_req, reply) => show(reply, 'log', { entries: await admin.adminLog(db) }));
  });
}
