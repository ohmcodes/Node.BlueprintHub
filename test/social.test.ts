import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { diffGraphs, neededEngine, summarize } from '../src/functions/graph.ts';
import { client, created, graph, post, registered, setup, type Client } from './helpers.ts';

let t: Awaited<ReturnType<typeof setup>>;
before(async () => { t = await setup(); });
after(() => t.close());

const anon = () => client(t.app);
const changed = (text: string) => graph.replace('Hello from BlueprintHub', text);
/** Graph text that refers to a project asset, so blueprints can be matched by it. */
const usesAsset = (path: string) => graph.replace('NodePosX=0\n', `NodePosX=0\n   Ref="/Game/${path}.${path.split('/').pop()}"\n`);
const idOf = async (slug: string) => (await t.db.get<{ id: number }>('SELECT id FROM blueprints WHERE slug=?', slug))!.id;

async function upload(c: Client, url: string, bytes: Buffer) {
  const page = await c.get('/how-to');
  const csrf = /name="csrf" content="([^"]+)"/.exec(page.body)![1];
  const part = (name: string, extra = '') => `--B\r\nContent-Disposition: form-data; name="${name}"${extra}\r\n\r\n`;
  return t.app.inject({
    method: 'POST', url, cookies: c.jar, headers: { 'content-type': 'multipart/form-data; boundary=B' },
    payload: Buffer.concat([
      Buffer.from(`${part('_csrf')}${csrf}\r\n${part('image', '; filename="a.png"\r\nContent-Type: image/png')}`),
      bytes, Buffer.from('\r\n--B--\r\n'),
    ]),
  });
}
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe('stars, forks and lists', () => {
  it('keeps favorites private, separate from stars, and behind the visibility rules', async () => {
    const author = await registered(t.app, 'favauthor');
    const fan = await registered(t.app, 'favfan');
    const slug = await created(author, { title: 'Bookmark me' });
    const tab = async (c: Client) => (await c.get('/portal/library?tab=favorites')).body;

    assert.equal((await anon().post(`/blueprint/${slug}/favorite`)).statusCode, 401);
    assert.equal((await fan.request('POST', `/blueprint/${slug}/favorite`, {})).statusCode, 403);
    assert.equal((await fan.post(`/blueprint/${slug}/favorite`)).statusCode, 303);
    assert.equal((await fan.post(`/blueprint/${slug}/favorite`)).statusCode, 303);
    assert.match(await tab(fan), new RegExp(slug));
    assert.ok(!(await tab(author)).includes(slug));
    assert.match((await fan.get(`/blueprint/${slug}`)).body, /Favorited[\s\S]*/);
    assert.match((await fan.get(`/blueprint/${slug}`)).body, /0 stars/);
    assert.ok(!(await fan.get('/portal/library?tab=stars')).body.includes(slug));
    assert.ok((await fan.get('/portal/export')).json().favorites[0].blueprint.endsWith(slug));

    // Made private afterwards: gone from the tab and unnamed in the download, and it cannot be added.
    await author.post(`/blueprint/${slug}/edit`, post({ title: 'Bookmark me', visibility: 'private', base_version: '1' }));
    assert.ok(!(await tab(fan)).includes(slug));
    assert.equal((await fan.get('/portal/export')).json().favorites[0].blueprint, null);
    assert.equal((await fan.post(`/blueprint/${slug}/favorite`)).statusCode, 404);
    await author.post(`/blueprint/${slug}/edit`, post({ title: 'Bookmark me', base_version: '1' }));
    assert.match(await tab(fan), new RegExp(slug));

    await fan.post(`/blueprint/${slug}/favorite`, { action: 'remove' });
    assert.ok(!(await tab(fan)).includes(slug));

    await fan.post(`/blueprint/${slug}/favorite`);
    await fan.post('/portal/delete-account', { confirm: 'favfan', password: 'test-password-123' });
    assert.equal((await t.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM favorites'))!.n, 0);
  });

  it('counts one vote per account, sorts by score and follows the visibility rules', async () => {
    const author = await registered(t.app, 'voteauthor');
    const fan = await registered(t.app, 'votefan');
    const slug = await created(author, { title: 'Vote on me' });
    const later = await created(author, { title: 'Newer, unvoted' });
    const url = `/blueprint/${slug}/vote`;
    const score = async () => (await t.db.get<{ n: number }>(
      'SELECT COALESCE(SUM(v.value), 0) AS n FROM votes v JOIN blueprints b ON b.id=v.blueprint_id WHERE b.slug=?', slug))!.n;

    assert.equal((await anon().post(url, { value: '1' })).statusCode, 401);
    assert.equal((await fan.request('POST', url, { value: '1' })).statusCode, 403);
    assert.equal((await fan.post(url, { value: '5' })).statusCode, 400);
    assert.equal((await fan.post(url)).statusCode, 400);
    const guest = anon();
    await guest.post('/guest');
    assert.equal((await guest.post(url, { value: '1' })).statusCode, 403);

    await fan.post(url, { value: '1' });
    await fan.post(url, { value: '1' });
    assert.equal(await score(), 1);
    const page = (await fan.get(`/blueprint/${slug}`)).body;
    assert.match(page, /score 1 ·/);
    assert.match(page, /value="0" title="Remove your up vote"/);
    const sorted = (await anon().get('/search?sort=score')).body;
    assert.ok(sorted.indexOf(slug) < sorted.indexOf(later));
    assert.match(sorted, /score 1 ·/);
    assert.equal((await fan.get('/portal/export')).json().votes[0].value, 1);

    await fan.post(url, { value: '-1' });
    assert.equal(await score(), -1);
    await fan.post(url, { value: '0' });
    assert.equal(await score(), 0);

    await fan.post(url, { value: '1' });
    await author.post(`/blueprint/${slug}/edit`, post({ title: 'Vote on me', visibility: 'private', base_version: '1' }));
    assert.equal((await fan.post(url, { value: '-1' })).statusCode, 404);
    assert.equal(await score(), 1);
    assert.equal((await fan.get('/portal/export')).json().votes[0].blueprint, null);

    await fan.post('/portal/delete-account', { confirm: 'votefan', password: 'test-password-123' });
    assert.equal((await t.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM votes'))!.n, 0);
  });

  it('stars into a category and sorts by stars and comments', async () => {
    const author = await registered(t.app, 'star-author');
    const fan = await registered(t.app, 'star-fan');
    const quiet = await created(author, { title: 'Quokka quiet' });
    const liked = await created(author, { title: 'Quokka liked' });
    await created(author, { title: 'Quokka newest' });
    await fan.post('/portal/categories', { name: 'Favourites' });
    const { id } = (await t.db.get<{ id: number }>("SELECT id FROM categories WHERE name='Favourites'"))!;
    assert.equal((await fan.post(`/blueprint/${liked}/star`, { category_id: String(id) })).statusCode, 303);
    await fan.post(`/blueprint/${liked}/star`, { category_id: String(id) });
    assert.match((await fan.get(`/blueprint/${liked}`)).body, /1 stars/);
    assert.match((await fan.get(`/portal/library?category=${id}`)).body, new RegExp(liked));
    const sorted = (await fan.get('/search?q=Quokka&sort=stars')).body;
    assert.ok(sorted.indexOf(liked) < sorted.indexOf(quiet));
    const starred = (await fan.get('/search?q=Quokka&has=stars')).body;
    assert.ok(starred.includes(liked) && !starred.includes(quiet));

    await fan.post(`/blueprint/${quiet}/comments`, { body: 'Nice **work** <script>x</script>' });
    const discussed = (await fan.get('/search?q=Quokka&sort=discussed')).body;
    assert.ok(discussed.indexOf(quiet) < discussed.indexOf(liked));
    const page = (await fan.get(`/blueprint/${quiet}`)).body;
    assert.match(page, /<strong>work<\/strong>/);
    assert.doesNotMatch(page, /<script>x/);
    assert.match((await anon().get('/')).body, /Most discussed/);

    // Another user's category cannot be used.
    assert.equal((await author.post(`/blueprint/${quiet}/star`, { category_id: String(id) })).statusCode, 404);
    await fan.post(`/blueprint/${liked}/star`, { action: 'remove' });
    assert.match((await fan.get(`/blueprint/${liked}`)).body, /0 stars/);
  });

  it('keeps guests from starring and commenting', async () => {
    const slug = await created(await registered(t.app, 'no-guests'));
    const guest = anon();
    await guest.post('/guest');
    assert.equal((await guest.post(`/blueprint/${slug}/star`)).statusCode, 403);
    assert.equal((await guest.post(`/blueprint/${slug}/comments`, { body: 'hi' })).statusCode, 403);
    assert.equal((await guest.post(`/blueprint/${slug}/fork`)).statusCode, 303);
  });

  it('forks without widening visibility', async () => {
    const author = await registered(t.app, 'forked');
    const forker = await registered(t.app, 'forker');
    const slug = await created(author, { visibility: 'unlisted', title: 'Fork me', tags: 'forky' });
    const res = await forker.post(`/blueprint/${slug}/fork`);
    const copy = String(res.headers.location).split('/').pop()!;
    assert.notEqual(copy, slug);
    const page = (await forker.get(`/blueprint/${copy}`)).body;
    assert.match(page, /Forked from <a href="\/blueprint\//);
    assert.match(page, /<span class="pill">unlisted</);
    assert.match((await forker.get('/portal/library?tab=forks')).body, new RegExp(copy));
    assert.equal((await t.db.get<{ flags: string }>('SELECT flags FROM blueprints WHERE slug=?', copy))!.flags, '');

    const secret = await created(author, { visibility: 'private' });
    assert.equal((await forker.post(`/blueprint/${secret}/fork`)).statusCode, 404);
  });

  it('lets only the writer, the owner or a maintainer delete a comment', async () => {
    const owner = await registered(t.app, 'c-owner');
    const writer = await registered(t.app, 'c-writer');
    const other = await registered(t.app, 'c-other');
    const slug = await created(owner);
    await writer.post(`/blueprint/${slug}/comments`, { body: 'removable remark' });
    const { id } = (await t.db.get<{ id: number }>("SELECT id FROM comments WHERE body='removable remark'"))!;
    assert.equal((await other.post(`/blueprint/${slug}/comments/${id}/delete`)).statusCode, 403);
    assert.equal((await owner.post(`/blueprint/${slug}/comments/${id}/delete`)).statusCode, 303);
    assert.doesNotMatch((await owner.get(`/blueprint/${slug}`)).body, /removable remark/);
  });
});

describe('collaboration', () => {
  it('lets a collaborator read and edit, but not manage', async () => {
    const owner = await registered(t.app, 'team-owner');
    const mate = await registered(t.app, 'team-mate');
    const slug = await created(owner, { visibility: 'private', title: 'Team graph' });
    assert.equal((await mate.get(`/blueprint/${slug}`)).statusCode, 404);
    assert.equal((await owner.post(`/blueprint/${slug}/collaborators`, { username: 'team-mate' })).statusCode, 303);
    assert.match((await mate.get(`/blueprint/${slug}`)).body, /team-mate/);
    assert.match((await mate.get('/portal/library?tab=shared')).body, new RegExp(slug));
    assert.match((await mate.get('/notifications')).body, /added you as a collaborator/);

    const save = (who: Client, over: Record<string, string>) =>
      who.post(`/blueprint/${slug}/edit`, post({ title: 'Team graph', base_version: '1', base_revision: '1', ...over }));
    // Visibility sent by a collaborator is ignored.
    assert.equal((await save(mate, { content: changed('From the mate'), visibility: 'public' })).statusCode, 303);
    assert.equal((await anon().get(`/blueprint/${slug}`)).statusCode, 404);
    assert.match((await owner.get('/notifications')).body, /edited/);
    // The owner started before that save.
    assert.equal((await save(owner, { content: changed('Too late') })).statusCode, 409);
    assert.equal((await mate.post(`/blueprint/${slug}/delete`)).statusCode, 404);
    assert.equal((await mate.post(`/blueprint/${slug}/collaborators`, { username: 'team-owner' })).statusCode, 403);

    const diff = (await mate.get(`/blueprint/${slug}/diff?a=1&b=2`)).body;
    assert.match(diff, /From the mate/);
    assert.match(diff, /K2Node_CallFunction_0/);
    assert.equal((await anon().get(`/blueprint/${slug}/diff`)).statusCode, 404);

    const { id } = (await t.db.get<{ id: number }>("SELECT id FROM users WHERE username='team-mate'"))!;
    await mate.post(`/blueprint/${slug}/collaborators/${id}/delete`);
    assert.equal((await mate.get(`/blueprint/${slug}`)).statusCode, 404);
    assert.doesNotMatch((await mate.get('/notifications')).body, /Team graph/);
  });

  it('refuses a stale save even when only the title changed', async () => {
    const owner = await registered(t.app, 'meta');
    const slug = await created(owner);
    const save = (title: string) => owner.post(`/blueprint/${slug}/edit`, post({ title, base_version: '1', base_revision: '1' }));
    assert.equal((await save('First')).statusCode, 303);
    assert.equal((await save('Second')).statusCode, 409);
  });
});

describe('related and media', () => {
  it('links blueprints by shared assets and by hand', async () => {
    const a = await registered(t.app, 'link-a');
    const b = await registered(t.app, 'link-b');
    const main = await created(a, { title: 'Main', content: usesAsset('Doors/BP_Door') });
    const same = await created(b, { title: 'Same asset', content: usesAsset('Doors/BP_Door') });
    const hidden = await created(b, { title: 'Hidden match', content: usesAsset('Doors/BP_Door'), visibility: 'unlisted' });
    const manual = await created(b, { title: 'Picked by hand', content: changed('other') });
    await a.post(`/blueprint/${main}/links`, { target: `http://localhost:3024/blueprint/${manual}` });
    // Linking someone else's unlisted blueprint must not publish it.
    await a.post(`/blueprint/${main}/links`, { target: hidden });
    const page = (await anon().get(`/blueprint/${main}`)).body;
    assert.match(page, new RegExp(same));
    assert.match(page, new RegExp(manual));
    assert.doesNotMatch(page, new RegExp(hidden));
    // Someone else's link does not put anything on the target's page. These two share no asset.
    assert.doesNotMatch((await anon().get(`/blueprint/${manual}`)).body, new RegExp(main));
    assert.equal((await b.post(`/blueprint/${main}/links/${await idOf(manual)}/delete`)).statusCode, 403);
  });

  it('stores images behind the visibility check', async () => {
    const owner = await registered(t.app, 'pics');
    const slug = await created(owner, { visibility: 'private' });
    assert.equal((await upload(owner, `/blueprint/${slug}/images`, Buffer.from('<svg/>'))).statusCode, 400);
    assert.equal((await upload(owner, `/blueprint/${slug}/images`, PNG)).statusCode, 303);
    const { id, file } = (await t.db.get<{ id: number; file: string }>('SELECT id, file FROM images ORDER BY id DESC'))!;
    const url = `/blueprint/${slug}/images/${id}`;
    assert.equal((await owner.get(url)).headers['content-type'], 'image/png');
    assert.equal((await anon().get(url)).statusCode, 404);
    assert.equal((await anon().get(`/uploads/${file}`)).statusCode, 404);
    await owner.post(`${url}/delete`);
    assert.equal(readdirSync(t.config.mediaDir).includes(file), false);
  });

  it('rejects multipart posts to routes that do not take files', async () => {
    const owner = await registered(t.app, 'multi');
    const slug = await created(owner);
    assert.equal((await upload(owner, `/blueprint/${slug}/delete`, PNG)).statusCode, 415);
    assert.equal((await owner.get(`/blueprint/${slug}`)).statusCode, 200);
  });

  it('accepts only https video links', async () => {
    const c = await registered(t.app, 'video');
    assert.equal((await c.post('/create', post({ video_url: 'javascript:alert(1)' }))).statusCode, 400);
    const slug = await created(c, { video_url: 'https://example.test/clip' });
    assert.match((await c.get(`/blueprint/${slug}`)).body, /href="https:\/\/example.test\/clip"/);
  });

  it('gives public blueprints a preview card, thumbnail and embed, and private ones none', async () => {
    const c = await registered(t.app, 'cards');
    const slug = await created(c, { title: 'Card me' });
    assert.match((await anon().get(`/blueprint/${slug}`)).body, /property="og:image" content="[^"]+thumb\.png/);
    const image = await anon().get(`/blueprint/${slug}/thumb.png`);
    assert.equal(image.headers['content-type'], 'image/png');
    assert.deepEqual([...image.rawPayload.subarray(1, 4)], [...Buffer.from('PNG')]);
    const embed = await anon().get(`/embed/${slug}`);
    assert.match(embed.headers['content-security-policy'] as string, /frame-ancestors \*/);
    assert.equal(embed.headers['set-cookie'], undefined);

    const secret = await created(c, { visibility: 'private' });
    assert.equal((await c.get(`/blueprint/${secret}/thumb.png`)).statusCode, 404);
    assert.equal((await c.get(`/embed/${secret}`)).statusCode, 404);
    // Only the site's own card, which says nothing about the blueprint.
    assert.doesNotMatch((await c.get(`/blueprint/${secret}`)).body, /thumb\.png/);
  });
});

describe('collections and follows', () => {
  it('shows a collection without leaking what the viewer may not see', async () => {
    const curator = await registered(t.app, 'curator');
    const author = await registered(t.app, 'other-author');
    const open = await created(author, { title: 'Open one' });
    const closing = await created(author, { title: 'Closing one' });
    const res = await curator.post('/collections', { name: 'Best of', visibility: 'public' });
    const url = String(res.headers.location);
    const slug = url.split('/').pop()!;
    await curator.post(`/blueprint/${open}/collect`, { collection: slug });
    await curator.post(`/blueprint/${closing}/collect`, { collection: slug });
    await t.db.run("UPDATE blueprints SET visibility='private' WHERE slug=?", closing);
    const page = (await anon().get(url)).body;
    assert.match(page, /Open one/);
    assert.doesNotMatch(page, /Closing one/);
    assert.match((await anon().get('/u/curator')).body, /Best of/);
    assert.equal((await author.post(url, { action: 'delete' })).statusCode, 404);
    await curator.post(url, { name: 'Best of', visibility: 'private' });
    assert.equal((await anon().get(url)).statusCode, 404);
  });

  it('notifies followers of an author or tag, once, and only when public', async () => {
    const author = await registered(t.app, 'followed');
    const fan = await registered(t.app, 'follower');
    await fan.post('/follow', { kind: 'author', name: 'followed', on: '1' });
    await fan.post('/follow', { kind: 'tag', name: 'followtag', on: '1' });
    const slug = await created(author, { title: 'Later public', visibility: 'private', tags: 'followtag' });
    assert.doesNotMatch((await fan.get('/notifications')).body, /Later public/);
    const save = (title: string, revision: string) => author.post(`/blueprint/${slug}/edit`,
      post({ title, tags: 'followtag', base_version: '1', base_revision: revision }));
    await save('Later public', '1');
    await save('Later public', '2');
    const page = (await fan.get('/notifications')).body;
    assert.equal(page.match(/<b>followed<\/b> published/g)?.length, 1);
    assert.match(page, /class="badge"/);
    await fan.post('/notifications/read');
    assert.doesNotMatch((await fan.get('/notifications')).body, /class="badge"/);
    await t.db.run("UPDATE blueprints SET visibility='private' WHERE slug=?", slug);
    assert.doesNotMatch((await fan.get('/notifications')).body, /Later public/);
  });
});

describe('graph reading', () => {
  it('stays fast on a crafted paste', () => {
    const long = 'a'.repeat(200_000);
    const nasty = `Begin Object Name="N"\nCustomProperties Pin (LinkedTo=(${long}))\nFunctionReference=(${'MemberParent=x'.repeat(20_000)})\n`
      + `End Object\n${'\n'.repeat(200_000)}`;
    const start = Date.now();
    summarize(nasty);
    neededEngine(nasty, '4.27');
    assert.ok(Date.now() - start < 1000, `took ${Date.now() - start} ms`);
  });

  it('summarises variables and dependencies and finds the engine needed', () => {
    const text = `${graph}Begin Object Class=/Script/BlueprintGraph.K2Node_VariableGet Name="K2Node_VariableGet_0"
   VariableReference=(MemberName="Health",bSelfContext=True)
   CustomProperties Pin (PinId=E1,PinName="Health",Direction="EGPD_Output",PinType.PinCategory="real",)
   Item="/Game/Items/DA_Key.DA_Key"
End Object
`;
    const summary = summarize(text);
    assert.deepEqual(summary.variables, [{ name: 'Health', type: 'real', get: 1, set: 0 }]);
    assert.ok(summary.functions.some((f) => f.name === 'KismetSystemLibrary.PrintString'));
    assert.deepEqual(summary.assets, ['/Game/Items/DA_Key']);
    assert.equal(neededEngine(text, '4.27'), '5.0');
    assert.equal(neededEngine(text, '5.4'), '5.4');
    assert.equal(neededEngine(graph, '4.27'), '4.27');
    assert.deepEqual(diffGraphs(graph, graph), []);
    assert.equal(diffGraphs(graph, text)[0].status, 'added');
  });
});
