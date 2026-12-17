import { createPublicKey, verify, type JsonWebKey } from 'node:crypto';
import { AppError } from './errors.ts';

type Jwk = JsonWebKey & { kid?: string };
export interface GoogleClaims { sub: string; email: string; email_verified: boolean; aud: string; iss: string; exp: number; }

const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
let cache: { keys: Jwk[]; until: number } | undefined;

/** Google's signing keys, cached for as long as Google's Cache-Control allows. */
export async function googleKeys(refresh = false): Promise<Jwk[]> {
  if (!refresh && cache && cache.until > Date.now()) return cache.keys;
  const response = await fetch(CERTS_URL, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new AppError('Google sign-in failed.', 502);
  const { keys } = (await response.json()) as { keys: Jwk[] };
  const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get('cache-control') ?? '')?.[1] ?? 3600);
  cache = { keys, until: Date.now() + maxAge * 1000 };
  return keys;
}

/** Checks the RS256 signature and the claims of an ID token; throws on anything off. */
export async function verifyIdToken(idToken: string, clientId: string, getKeys: (refresh?: boolean) => Promise<Jwk[]> = googleKeys) {
  const fail = () => new AppError('Google sign-in failed.');
  const [head, body, signature] = idToken.split('.');
  if (!head || !body || !signature) throw fail();
  let header: { alg?: string; kid?: string };
  let claims: GoogleClaims;
  try {
    header = JSON.parse(Buffer.from(head, 'base64url').toString());
    claims = JSON.parse(Buffer.from(body, 'base64url').toString());
  } catch {
    throw fail();
  }
  if (header.alg !== 'RS256' || !header.kid) throw fail();
  // Google rotates keys: an unknown kid gets one fresh fetch before it is refused.
  const jwk = (await getKeys()).find((k) => k.kid === header.kid) ?? (await getKeys(true)).find((k) => k.kid === header.kid);
  if (!jwk) throw fail();
  const valid = verify('RSA-SHA256', Buffer.from(`${head}.${body}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(signature, 'base64url'));
  if (!valid || claims.aud !== clientId || !/^(https:\/\/)?accounts\.google\.com$/.test(claims.iss)
    || claims.exp * 1000 < Date.now() || claims.email_verified !== true) {
    throw fail();
  }
  return claims;
}
