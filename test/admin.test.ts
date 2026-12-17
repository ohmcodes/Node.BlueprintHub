import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { cleanup, cleanupPreview } from '../src/functions/admin.ts';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createBackup, filesDir, listBackups, restoreBackup } from '../src/functions/backup.ts';
import { getUserByName } from '../src/functions/users.ts';
import { openDb } from '../src/libs/db.ts';
import { client, created, registered, setup, type Client } from './helpers.ts';

let t: Awaited<ReturnType<typeof setup>>;
let boss: Client;

before(async () => {
  t = await setup();
  boss = await registered(t.app, 'boss');
  await t.db.run("UPDATE users SET role='admin', totp_secret='JBSWY3DPEHPK3PXP' WHERE username='boss'");
});
after(() => t.close());

describe('admin', () => {
  it('looks like it does not exist to everyone else', async () => {
    const user = await registered(t.app, 'plain');
    for (const url of ['/admin', '/admin/users', '/admin/backup']) {
      assert.equal((await user.get(url)).statusCode, 404, url);
      assert.equal((await client(t.app).get(url)).statusCode, 404, url);
      assert.equal((await boss.get(url)).statusCode, 200, url);
    }
    assert.equal((await user.post('/admin/export')).statusCode, 404);
  });

  it('renders every tab', async () => {
    for (const url of ['/admin/review', '/admin/cleanup', '/admin/messages', '/admin/log']) {
      assert.equal((await boss.get(url)).statusCode, 200, url);
    }
  });

  it('bans a user: signed out, blocked, content hidden', async () => {
    const bad = await registered(t.app, 'spammer');
    const slug = await created(bad);
    const { id } = (await getUserByName(t.db, 'spammer'))!;
    await boss.post(`/admin/users/${id}`, { action: 'ban', reason: 'spam' });
    assert.equal((await bad.get('/portal')).statusCode, 303);
    assert.equal((await bad.post('/login', { identity: 'spammer', password: 'test-password-123' })).statusCode, 403);
    assert.equal((await client(t.app).get(`/blueprint/${slug}`)).statusCode, 404);
    await boss.post(`/admin/users/${id}`, { action: 'unban' });
    assert.equal((await client(t.app).get(`/blueprint/${slug}`)).statusCode, 200);
  });

  it('handles reports: hide, restore, delete', async () => {
    const author = await registered(t.app, 'reported');
    const slug = await created(author, { title: 'Reported one' });
    const anon = client(t.app);
    await anon.post(`/blueprint/${slug}/report`, { reason: 'stolen asset' });
    assert.match((await boss.get('/admin/review')).body, /stolen asset/);
    await boss.post(`/admin/blueprints/${slug}`, { action: 'hide' });
    assert.equal((await anon.get(`/blueprint/${slug}`)).statusCode, 404);
    assert.doesNotMatch((await boss.get('/admin/review')).body, /stolen asset/);
    await boss.post(`/admin/blueprints/${slug}`, { action: 'restore' });
    assert.equal((await anon.get(`/blueprint/${slug}`)).statusCode, 200);
  });

  it('flags duplicates', async () => {
    const c = await registered(t.app, 'copycat');
    await created(c);
    assert.match((await boss.get('/admin/review')).body, /duplicate/);
  });

  it('previews and runs cleanup', async () => {
    const c = await registered(t.app, 'cleaner');
    const slug = await created(c, { expiration: '1h' });
    await t.db.run('UPDATE blueprints SET expires_at=1 WHERE slug=?', slug);
    assert.equal((await cleanupPreview(t.db, t.config)).expired, 1);
    const admin = (await getUserByName(t.db, 'boss'))!;
    await cleanup(t.db, t.config, admin, ['expired']);
    await t.db.run('UPDATE blueprints SET deleted_at=1 WHERE slug=?', slug);
    await cleanup(t.db, t.config, admin, ['purge', 'guests', 'sessions', 'resets', 'uploads']);
    assert.equal(await t.db.get('SELECT 1 FROM blueprints WHERE slug=?', slug), undefined);
    assert.equal((await boss.post('/admin/cleanup', { do_sessions: '1' })).statusCode, 400);
  });

  it('writes a backup that opens, and only hands it out with the password', async () => {
    const name = await createBackup(t.db, t.config);
    const copy = openDb(join(t.config.backupDir, name));
    assert.ok((await copy.get<{ n: number }>('SELECT COUNT(*) AS n FROM users'))!.n > 0);
    copy.close();
    assert.equal((await listBackups(t.config)).length, 1);
    assert.equal((await boss.post('/admin/backup/download', { name, password: 'nope' })).statusCode, 403);
    assert.equal((await boss.post('/admin/backup/download', { name, password: 'test-password-123' })).statusCode, 200);
    assert.equal((await boss.post('/admin/backup/download', { name: '../blueprinthub.db', password: 'test-password-123' })).statusCode, 404);
    const exported = (await boss.post('/admin/export')).body;
    assert.doesNotMatch(exported, /password_hash/);
  });
  it('restores a backup, keeping what it replaced and signing everyone out', async () => {
    const slug = await created(boss, { title: 'Before the backup' });
    const name = await createBackup(t.db, t.config);
    const later = await created(boss, { title: 'After the backup' });
    const restore = (over: Record<string, string>) => boss.post('/admin/backup/restore',
      { name, password: 'test-password-123', confirm: '1', ...over });
    assert.equal((await restore({ password: 'nope' })).statusCode, 403);
    assert.equal((await restore({ confirm: '' })).statusCode, 400);
    assert.equal((await restore({ name: '../blueprinthub.db' })).statusCode, 404);
    assert.equal((await restore({})).statusCode, 303);

    assert.ok(await t.db.get('SELECT 1 FROM blueprints WHERE slug=?', slug));
    assert.equal(await t.db.get('SELECT 1 FROM blueprints WHERE slug=?', later), undefined);
    assert.ok(await t.db.get("SELECT 1 FROM blueprints_fts WHERE blueprints_fts MATCH 'before'"));
    assert.equal(await t.db.get("SELECT 1 FROM blueprints_fts WHERE blueprints_fts MATCH 'after'"), undefined);
    assert.equal(await t.db.get('SELECT 1 FROM sessions'), undefined);
    assert.deepEqual(await t.db.all('PRAGMA foreign_key_check'), []);
    // The newest backup holds what was replaced.
    const [kept] = await listBackups(t.config);
    const copy = openDb(join(t.config.backupDir, kept.name));
    assert.ok(await copy.get('SELECT 1 FROM blueprints WHERE slug=?', later));
    copy.close();
  });

  it('keeps uploaded files with each backup and prunes them with it', async () => {
    writeFileSync(join(t.config.mediaDir, 'kept.png'), 'image');
    const config = { ...t.config, backupKeep: 1 };
    const first = await createBackup(t.db, config);
    assert.equal(readFileSync(join(filesDir(config, first), 'media', 'kept.png'), 'utf8'), 'image');
    await new Promise((ok) => setTimeout(ok, 5));
    const second = await createBackup(t.db, config);
    assert.ok(existsSync(join(filesDir(config, second), 'media', 'kept.png')));
    assert.ok(!existsSync(filesDir(config, first)), 'old file snapshot removed');
    rmSync(join(t.config.mediaDir, 'kept.png'));
    await restoreBackup(t.db, config, second);
    assert.equal(readFileSync(join(t.config.mediaDir, 'kept.png'), 'utf8'), 'image', 'missing image put back');
  });
});
