import type { Config } from '../config.ts';
import type { Db } from '../libs/db.ts';
import { sendMail } from '../libs/mail.ts';
import { sha256, token } from '../libs/crypto.ts';
import { AppError } from '../libs/errors.ts';
import type { User } from './users.ts';

export const VERIFY_MS = 3 * 86_400_000;

/** A fresh link for the account's current address, or null when there is nothing to verify. */
export async function startVerification(db: Db, user: Pick<User, 'id' | 'email' | 'email_verified_at'>) {
  if (!user.email || user.email_verified_at) return null;
  const secret = token();
  await db.tx(async (q) => {
    await q.run('DELETE FROM email_verifications WHERE user_id = ?', user.id);
    await q.run('INSERT INTO email_verifications (id, user_id, email, expires_at) VALUES (?,?,?,?)',
      sha256(secret), user.id, user.email, Date.now() + VERIFY_MS);
  });
  return secret;
}

/** Marks the address verified if the link is valid and the account still uses the address it was sent to. */
export async function verifyEmail(db: Db, secret: string) {
  return db.tx(async (q) => {
    const row = await q.get<{ user_id: number; email: string }>(
      'SELECT user_id, email FROM email_verifications WHERE id = ? AND expires_at > ?', sha256(secret), Date.now());
    if (!row) throw new AppError('That link is invalid or has expired. Send a new one from your settings.');
    const { changes } = await q.run(
      'UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ? AND email = ?', Date.now(), row.user_id, row.email);
    await q.run('DELETE FROM email_verifications WHERE user_id = ?', row.user_id);
    if (!changes) throw new AppError('That link was sent to an address this account no longer uses.');
    return row.user_id;
  });
}

/** Sends the link in the background: a slow or failing mail server must not hold up or break the page. */
export async function sendVerification(db: Db, config: Config, user: Pick<User, 'id' | 'email' | 'email_verified_at'>) {
  const secret = await startVerification(db, user);
  if (!secret) return false;
  sendMail(config, user.email!, 'Confirm your BlueprintHub email address',
    `Open this link within three days to confirm this address for your BlueprintHub account:\n${config.baseUrl}/verify-email?token=${secret}\n\nIf you did not create an account, ignore this mail.\n`)
    .catch((error) => console.error('Verification mail failed:', error));
  return true;
}
