import { stat } from 'node:fs/promises';
import type { Config } from '../config.ts';
import type { Db } from '../libs/db.ts';

/** Request counts since start, by status class (2xx, 3xx, ...). In memory, like the rate limits. */
const requests = new Map<string, { count: number; seconds: number }>();

export function recordRequest(status: number, ms: number) {
  const key = `${Math.floor(status / 100)}xx`;
  const entry = requests.get(key) ?? { count: 0, seconds: 0 };
  entry.count++;
  entry.seconds += ms / 1000;
  requests.set(key, entry);
}

/** Prometheus text format, built by hand: a few lines do not need a client library. */
export async function metricsText(db: Db, config: Config) {
  const lines: string[] = [];
  const metric = (name: string, type: string, help: string, values: [string, number][]) => {
    lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`);
    for (const [labels, value] of values) lines.push(`${name}${labels} ${value}`);
  };
  const byClass = [...requests].sort(([a], [b]) => a.localeCompare(b));
  metric('blueprinthub_http_requests_total', 'counter', 'HTTP requests since start, by status class.',
    byClass.map(([k, v]) => [`{status="${k}"}`, v.count]));
  metric('blueprinthub_http_request_seconds_total', 'counter', 'Time spent answering requests, by status class.',
    byClass.map(([k, v]) => [`{status="${k}"}`, Number(v.seconds.toFixed(3))]));
  metric('blueprinthub_uptime_seconds', 'gauge', 'Seconds since the process started.', [['', Math.round(process.uptime())]]);
  metric('blueprinthub_memory_rss_bytes', 'gauge', 'Resident memory of the process.', [['', process.memoryUsage.rss()]]);
  const size = await stat(config.dbPath).then((s) => s.size).catch(() => 0);
  metric('blueprinthub_database_bytes', 'gauge', 'Size of the SQLite file (without the WAL).', [['', size]]);
  const count = async (sql: string) => Number((await db.get<{ n: number }>(sql))?.n ?? 0);
  metric('blueprinthub_users', 'gauge', 'Accounts that are not guests.', [['', await count('SELECT COUNT(*) AS n FROM users WHERE is_guest = 0')]]);
  metric('blueprinthub_blueprints', 'gauge', 'Blueprints that are not deleted.', [['', await count('SELECT COUNT(*) AS n FROM blueprints WHERE deleted_at IS NULL')]]);
  return `${lines.join('\n')}\n`;
}
