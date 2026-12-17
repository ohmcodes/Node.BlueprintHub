import { copyFile, link, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Config } from '../config.ts';
import { openDb, type Db } from '../libs/db.ts';
import { migrations } from '../libs/migrations.ts';
import { AppError } from '../libs/errors.ts';

const NAME = /^blueprinthub-[0-9T-]+\.db$/;

export async function listBackups(config: Config) {
  await mkdir(config.backupDir, { recursive: true });
  const names = (await readdir(config.backupDir)).filter((n) => NAME.test(n)).sort().reverse();
  return Promise.all(names.map(async (name) => {
    const info = await stat(join(config.backupDir, name));
    return { name, size: info.size, created: info.mtimeMs };
  }));
}

/** Next to `<name>.db`: the uploaded avatars and blueprint images at that moment. */
export const filesDir = (config: Config, name: string) => join(config.backupDir, name.replace(/\.db$/, '.files'));

/**
 * Uploaded files are never changed after they are written (each gets a new random name),
 * so hard links are a complete copy that costs no extra space.
 */
async function snapshotFiles(from: string, to: string) {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile()) continue;
    await link(join(from, entry.name), join(to, entry.name)).catch(async (error: NodeJS.ErrnoException) => {
      // Restoring only adds what is missing, so a file that is already there stays.
      if (error.code === 'EEXIST') return;
      if (error.code !== 'EXDEV' && error.code !== 'EPERM') throw error;
      await copyFile(join(from, entry.name), join(to, entry.name));
    });
  }
}

/** VACUUM INTO writes a consistent copy while the site keeps running. */
export async function createBackup(db: Db, config: Config) {
  await mkdir(config.backupDir, { recursive: true });
  const name = `blueprinthub-${new Date().toISOString().replace(/[:.]/g, '-').replace('Z', '')}.db`;
  await db.exec(`VACUUM INTO '${join(config.backupDir, name).replaceAll("'", "''")}'`);
  await snapshotFiles(config.uploadDir, join(filesDir(config, name), 'uploads'));
  await snapshotFiles(config.mediaDir, join(filesDir(config, name), 'media'));
  for (const old of (await listBackups(config)).slice(Math.max(1, config.backupKeep))) {
    await rm(join(config.backupDir, old.name), { force: true });
    await rm(filesDir(config, old.name), { recursive: true, force: true });
  }
  return name;
}

export const backupPath = (config: Config, name: string) => (NAME.test(name) ? join(config.backupDir, name) : null);

/** Why a file cannot be restored from, or empty. */
function unusable(path: string) {
  try {
    const file = new DatabaseSync(path, { readOnly: true });
    try {
      const one = (sql: string) => Object.values(file.prepare(sql).get() as object)[0];
      if (one('PRAGMA integrity_check') !== 'ok') return 'That backup is damaged.';
      if (Number(one('PRAGMA user_version')) > migrations.length) return 'That backup is from a newer version of the site.';
      // Without one, nobody could run the site afterwards.
      if (!one("SELECT COUNT(*) FROM users WHERE role='admin'")) return 'That backup has no administrator.';
      return '';
    } finally {
      file.close();
    }
  } catch {
    return 'That file is not a BlueprintHub backup.';
  }
}

/**
 * Puts the database back as it was in a backup. The current data is backed up first, and everyone is
 * signed out. Images saved with the backup that are missing now are put back; none are removed.
 * @returns the name of the backup made of what was replaced
 */
export async function restoreBackup(db: Db, config: Config, name: string) {
  const source = backupPath(config, name);
  if (!source) throw new AppError('No such backup.', 404);
  // A working copy: making the safety backup may prune the chosen one, and migrating changes the file.
  const copy = join(config.backupDir, 'restoring.tmp');
  await copyFile(source, copy);
  try {
    const problem = unusable(copy);
    if (problem) throw new AppError(problem);
    // Brings an older backup up to the current tables.
    openDb(copy).close();
    // Before the safety backup, which may prune the chosen backup's files.
    await snapshotFiles(join(filesDir(config, name), 'uploads'), config.uploadDir);
    await snapshotFiles(join(filesDir(config, name), 'media'), config.mediaDir);
    const kept = await createBackup(db, config);
    await db.restore(copy);
    // Old sign-ins must not come back to life.
    await db.run('DELETE FROM sessions');
    return kept;
  } finally {
    for (const end of ['', '-wal', '-shm']) await rm(copy + end, { force: true });
  }
}

export function scheduleBackups(db: Db, config: Config) {
  if (!config.backupIntervalHours) return () => {};
  const interval = config.backupIntervalHours * 3_600_000;
  const run = async () => {
    try {
      const [latest] = await listBackups(config);
      if (!latest || Date.now() - latest.created >= interval) await createBackup(db, config);
    } catch (error) {
      console.error('Automatic backup failed:', error);
    }
  };
  void run();
  const timer = setInterval(run, Math.min(interval, 3_600_000));
  timer.unref();
  return () => clearInterval(timer);
}
