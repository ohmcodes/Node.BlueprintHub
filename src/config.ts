import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const production = env.NODE_ENV === 'production';
  if (production && (env.SECRET ?? '').length < 32) {
    throw new Error('SECRET must be at least 32 characters in production.');
  }
  // Lets whoever deploys the site enrol a maintainer at /admin/setup.
  const adminKey = env.ADMIN_KEY || '';
  if (adminKey && adminKey.length < 16) throw new Error('ADMIN_KEY must be at least 16 characters.');
  if (env.METRICS_TOKEN && env.METRICS_TOKEN.length < 16) throw new Error('METRICS_TOKEN must be at least 16 characters.');
  const port = Number(env.PORT || 3024);
  const dataDir = resolve(env.DATA_DIR || './blueprinthub');
  return {
    production,
    port,
    host: env.HOST || '127.0.0.1',
    baseUrl: (env.BASE_URL || `http://localhost:${port}`).replace(/\/$/, ''),
    // A random development secret only invalidates forms opened before a restart.
    secret: env.SECRET || randomBytes(32).toString('hex'),
    // "true" trusts any hop (only safe if the port is not reachable directly); a comma list trusts just those proxies.
    trustProxy: !env.TRUST_PROXY || env.TRUST_PROXY === 'false' ? false
      : env.TRUST_PROXY === 'true' ? true : env.TRUST_PROXY.split(',').map((ip) => ip.trim()).filter(Boolean),
    rateLimit: env.RATE_LIMIT !== 'off',
    // info also logs every request; pino rejects unknown levels at startup.
    logLevel: env.LOG_LEVEL || 'warn',
    dataDir,
    dbPath: join(dataDir, 'blueprinthub.db'),
    uploadDir: join(dataDir, 'uploads'),
    // Blueprint images: served through a route that checks visibility, never as static files.
    mediaDir: join(dataDir, 'media'),
    backupDir: join(dataDir, 'backups'),
    maxPasteBytes: Number(env.MAX_PASTE_BYTES || 1_000_000),
    google: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
      : null,
    adminKey,
    // /metrics answers only with this bearer token; empty turns the endpoint off.
    metricsToken: env.METRICS_TOKEN || '',
    // A host with a user but no password is not ready, so mail goes to the console instead of failing.
    smtp: env.SMTP_HOST && (!env.SMTP_USER || env.SMTP_PASS)
      ? {
        host: env.SMTP_HOST,
        port: Number(env.SMTP_PORT || 587),
        secure: Number(env.SMTP_PORT) === 465,
        // Never send the password over a connection that did not switch to TLS.
        requireTLS: Boolean(env.SMTP_USER),
        auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS! } : undefined,
      }
      : null,
    mailFrom: env.SMTP_FROM || 'BlueprintHub <no-reply@localhost>',
    feedbackUrl: env.FEEDBACK_URL || 'https://github.com/ohmcodes/Node.BlueprintHub/issues/new?template=feedback.yml',
    discordUrl: env.DISCORD_URL || '',
    contactEmail: env.CONTACT_EMAIL || '',
    backupIntervalHours: Number(env.BACKUP_INTERVAL_HOURS ?? 24),
    backupKeep: Number(env.BACKUP_KEEP || 7),
  };
}

export type Config = ReturnType<typeof loadConfig>;
