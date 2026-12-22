import { AppError } from './errors.ts';

/**
 * Counts failures per key in memory. Route limits are per address; this one is per account,
 * so guessing one password from many addresses is also stopped. The window is short so
 * an attacker cannot lock a real user out for long.
 */
export function failureLimiter(max = 10, windowMs = 15 * 60_000, message = 'Too many failed attempts. Try again in a few minutes.') {
  const hits = new Map<string, { count: number; until: number }>();
  const current = (key: string) => {
    const entry = hits.get(key);
    if (entry && entry.until <= Date.now()) hits.delete(key);
    return hits.get(key);
  };
  return {
    check(key: string) {
      if ((current(key)?.count ?? 0) >= max) throw new AppError(message, 429);
    },
    fail(key: string) {
      const entry = current(key);
      if (entry) entry.count++;
      else {
        if (hits.size > 10_000) hits.clear();
        hits.set(key, { count: 1, until: Date.now() + windowMs });
      }
    },
    reset: (key: string) => { hits.delete(key); },
  };
}
