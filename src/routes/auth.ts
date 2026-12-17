import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { destroySession } from '../functions/sessions.ts';
import { PENDING_MS, pendingCookie, pendingUser, useCode } from '../functions/two-factor.ts';
import { sendVerification, verifyEmail } from '../functions/verification.ts';
import { createGuest, getUser, googleSignIn, login, register, requestReset, resetPassword, type User } from '../functions/users.ts';
import { safeEqual, token } from '../libs/crypto.ts';
import { AppError, notFound } from '../libs/errors.ts';
import { failureLimiter } from '../libs/limiter.ts';
import { verifyIdToken } from '../libs/google.ts';
import { sendMail } from '../libs/mail.ts';
import { body, cookieOptions, query, safeNext, signIn, tight, type Body, type Ctx } from '../libs/web.ts';

export default function authRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, config } = ctx;
  const failures = failureLimiter();

  /** Re-render the same form with the message instead of a bare error page. */
  async function form(req: FastifyRequest, reply: FastifyReply, view: string, title: string, work: (b: Body) => Promise<unknown>) {
    const values = body(req);
    try {
      return await work(values);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return reply.page(view, { title, values, error: error.message, next: values.next }, error.status);
    }
  }

  /** After the first factor: a session straight away, or the code page for accounts with two-factor sign-in. */
  async function finish(req: FastifyRequest, reply: FastifyReply, user: User, next: string) {
    if (!user.totp_secret) {
      await signIn(ctx, req, reply, user.id);
      return reply.redirect(next, 303);
    }
    reply.setCookie('bh_2fa', pendingCookie(config.secret, user), cookieOptions(config, PENDING_MS));
    return reply.redirect(`/login/2fa?next=${encodeURIComponent(next)}`, 303);
  }

  const codePage = { title: 'Two-factor code', values: {} };
  app.get('/login/2fa', async (req, reply) => {
    if (!await pendingUser(db, config.secret, req.cookies.bh_2fa)) return reply.redirect('/login', 303);
    return reply.page('pages/two-factor', { ...codePage, next: query(req).next });
  });
  app.post('/login/2fa', tight(10, '1 minute'), (req, reply) => form(req, reply, 'pages/two-factor', codePage.title, async (b) => {
    const user = await pendingUser(db, config.secret, req.cookies.bh_2fa);
    if (!user) return reply.redirect('/login', 303);
    const key = `2fa:${user.id}`;
    if (config.rateLimit) failures.check(key);
    try {
      await useCode(db, user.id, b.code ?? '');
    } catch (error) {
      failures.fail(key);
      throw error;
    }
    failures.reset(key);
    reply.clearCookie('bh_2fa', { path: '/' });
    await signIn(ctx, req, reply, user.id);
    return reply.redirect(safeNext(b.next), 303);
  }));

  app.get('/login', (req, reply) => reply.page('pages/login', { title: 'Sign in', values: {}, next: query(req).next }));
  app.post('/login', tight(10, '1 minute'), (req, reply) => form(req, reply, 'pages/login', 'Sign in', async (b) => {
    const identity = (b.identity ?? '').trim();
    const key = identity.toLowerCase();
    if (config.rateLimit) failures.check(key);
    let user: User;
    try {
      user = await login(db, identity, b.password ?? '');
    } catch (error) {
      failures.fail(key);
      throw error;
    }
    failures.reset(key);
    return finish(req, reply, user, safeNext(b.next));
  }));

  app.get('/register', (req, reply) => reply.page('pages/register', { title: 'Create account', values: {}, next: query(req).next }));
  app.post('/register', tight(5, '10 minutes'), (req, reply) => form(req, reply, 'pages/register', 'Create account', async (b) => {
    const id = await register(db, (b.username ?? '').trim(), (b.email ?? '').trim(), b.password ?? '', req.user);
    await sendVerification(db, config, (await getUser(db, id))!);
    await signIn(ctx, req, reply, id);
    return reply.redirect(safeNext(b.next), 303);
  }));

  app.post('/guest', tight(5, '1 hour'), async (req, reply) => {
    if (!req.user) await signIn(ctx, req, reply, await createGuest(db));
    return reply.redirect(safeNext(body(req).next, '/create'), 303);
  });

  app.post('/logout', async (req, reply) => {
    if (req.sid) await destroySession(db, req.sid);
    reply.clearCookie('bh_s', { path: '/' });
    return reply.redirect('/', 303);
  });

  app.get('/verify-email', tight(20, '10 minutes'), async (req, reply) => {
    try {
      await verifyEmail(db, query(req).token ?? '');
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return reply.page('pages/error', { title: 'Email not confirmed', message: error.message, status: error.status }, error.status);
    }
    return reply.redirect(req.user ? '/portal/settings?verified=1' : '/login', 303);
  });

  app.get('/forgot', (_req, reply) => reply.page('pages/forgot', { title: 'Reset password', values: {} }));
  app.post('/forgot', tight(5, '1 hour'), async (req, reply) => {
    const found = await requestReset(db, (body(req).email ?? '').trim());
    if (found) {
      // Not awaited: the response must not reveal by its timing whether the account exists.
      sendMail(config, found.user.email!, 'Reset your BlueprintHub password',
        `Open this link within one hour to set a new password:\n${config.baseUrl}/reset?token=${found.token}\n`)
        .catch((error) => console.error('Reset mail failed:', error));
    }
    return reply.page('pages/forgot', { title: 'Reset password', values: {}, sent: true });
  });

  app.get('/reset', (req, reply) => reply.page('pages/reset', { title: 'New password', values: { token: query(req).token } }));
  app.post('/reset', tight(10, '1 hour'), (req, reply) => form(req, reply, 'pages/reset', 'New password', async (b) => {
    await resetPassword(db, b.token ?? '', b.password ?? '');
    return reply.redirect('/login', 303);
  }));

  const redirectUri = `${config.baseUrl}/auth/google/callback`;

  app.get('/auth/google', tight(10, '1 minute'), (_req, reply) => {
    if (!config.google) throw notFound();
    const state = token();
    reply.setCookie('bh_oauth', state, cookieOptions(config, 600_000));
    return reply.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: config.google.clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email', state,
    })}`);
  });

  app.get('/auth/google/callback', tight(10, '1 minute'), async (req, reply) => {
    if (!config.google) throw notFound();
    const { code, state } = query(req);
    const expected = req.cookies.bh_oauth;
    reply.clearCookie('bh_oauth', { path: '/' });
    if (!code || !state || !expected || !safeEqual(state, expected)) throw new AppError('Google sign-in was cancelled or expired.');
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        code, client_id: config.google.clientId, client_secret: config.google.clientSecret,
        redirect_uri: redirectUri, grant_type: 'authorization_code',
      }),
    });
    const { id_token } = (await response.json()) as { id_token?: string };
    if (!response.ok || !id_token) throw new AppError('Google sign-in failed.');
    const claims = await verifyIdToken(id_token, config.google.clientId);
    const userId = await googleSignIn(db, String(claims.sub), String(claims.email), req.user);
    return finish(req, reply, (await getUser(db, userId))!, '/portal');
  });
}
