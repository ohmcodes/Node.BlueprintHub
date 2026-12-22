import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.ts';
import type { Db } from './db.ts';
import type { Actor } from '../functions/api-keys.ts';
import type { User } from '../functions/users.ts';
import { createSession, destroySession, SESSION_MS } from '../functions/sessions.ts';
import { safeEqual } from './crypto.ts';
import { AppError } from './errors.ts';

declare module 'fastify' {
  interface FastifyContextConfig { multipart?: boolean; }
  interface FastifyRequest { user?: User; csrf: string; sid: string; unread: number; actor?: Actor; }
  interface FastifyReply { page(view: string, data?: Record<string, unknown>, status?: number): FastifyReply; }
}

export interface Ctx { config: Config; db: Db; }
export type Body = Record<string, string | undefined>;
export const body = (req: FastifyRequest) => (req.body ?? {}) as Body;
export const query = (req: FastifyRequest) => (req.query ?? {}) as Body;
export const param = (req: FastifyRequest, name: string) => (req.params as Record<string, string>)[name];

export const cookieOptions = (config: Config, maxAgeMs: number) => ({
  path: '/', httpOnly: true, sameSite: 'lax' as const,
  secure: config.baseUrl.startsWith('https://'), maxAge: Math.floor(maxAgeMs / 1000),
});

/** A fresh session id on every sign-in, so a planted cookie is never promoted. */
export async function signIn(ctx: Ctx, req: FastifyRequest, reply: FastifyReply, userId: number) {
  if (req.sid) await destroySession(ctx.db, req.sid);
  reply.setCookie('bh_s', await createSession(ctx.db, userId), cookieOptions(ctx.config, SESSION_MS));
}

export function checkCsrf(req: FastifyRequest, sent: unknown) {
  if (typeof sent !== 'string' || !safeEqual(sent, req.csrf)) {
    throw new AppError('This form expired. Reload the page and try again.', 403);
  }
}

export function requireUser(req: FastifyRequest): User {
  if (!req.user) throw new AppError('Sign in first.', 401);
  return req.user;
}

/** Only same-site paths, so `?next=` cannot send people elsewhere. */
export const safeNext = (value: string | undefined, fallback = '/portal') =>
  value && /^\/(?![/\\])[\w\-./?=&%]*$/.test(value) ? value : fallback;

export const tight = (max: number, timeWindow: string) => ({ config: { rateLimit: { max, timeWindow } } });
