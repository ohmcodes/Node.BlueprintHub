import { existsSync } from 'node:fs';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { scheduleBackups } from './functions/backup.ts';
import { openDb } from './libs/db.ts';

// Read here, not with --env-file: under --watch-path that flag watches the whole folder, so the
// server's own database writes restarted it forever. Variables already set still win.
if (existsSync('.env')) process.loadEnvFile();
const config = loadConfig();
const db = openDb(config.dbPath);
const app = await buildApp(config, db, { logger: true });
const stopBackups = scheduleBackups(db, config);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    stopBackups();
    await app.close();
    db.close();
    process.exit(0);
  });
}

// A longer queue so a burst of new connections waits instead of being refused.
await app.listen({ port: config.port, host: config.host, backlog: 2048 });
console.log(`BlueprintHub on ${config.baseUrl}`);
