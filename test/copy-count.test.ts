import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, created, registered, setup } from './helpers.ts';

let t: Awaited<ReturnType<typeof setup>>;
before(async () => { t = await setup(); });
after(() => t.close());

const stored = async (slug: string) => (await t.db.get<{ copies: number }>('SELECT copies FROM blueprints WHERE slug=?', slug))!.copies;
const embedCopy = (slug: string, remoteAddress: string) => t.app.inject({ method: 'POST', url: `/embed/${slug}/copy`, remoteAddress });

describe('copy count', () => {
  it('counts once per address and never the owner', async () => {
    const owner = await registered(t.app, 'copyowner');
    const slug = await created(owner);
    assert.equal((await owner.post(`/blueprint/${slug}/copy`)).json().copies, 0);

    const visitor = client(t.app);
    assert.equal((await visitor.post(`/blueprint/${slug}/copy`)).json().copies, 1);
    assert.equal((await visitor.post(`/blueprint/${slug}/copy`)).json().copies, 1);
    // The embed sends no cookie or token, and shares the once-a-day rule.
    const same = await embedCopy(slug, '127.0.0.1');
    assert.equal(same.json().copies, 1);
    assert.equal(same.cookies.length, 0);
    assert.equal((await embedCopy(slug, '10.0.0.2')).json().copies, 2);
    assert.equal(await stored(slug), 2);

    const page = (await visitor.get(`/blueprint/${slug}`)).body;
    assert.match(page, /<span id="copy-count">2<\/span> copies/);
    assert.match(page, /title="Views".*<span>\d+<\/span> views/);
    assert.match((await visitor.get(`/embed/${slug}`)).body, new RegExp(`data-count="/embed/${slug}/copy"`));
  });

  it('needs the form token on the page route, and visibility on both', async () => {
    const owner = await registered(t.app, 'copyprivate');
    const slug = await created(owner, { visibility: 'private' });
    assert.equal((await client(t.app).request('POST', `/blueprint/${slug}/copy`, {})).statusCode, 403);
    assert.equal((await client(t.app).post(`/blueprint/${slug}/copy`)).statusCode, 404);
    assert.equal((await embedCopy(slug, '10.0.0.3')).statusCode, 404);
    assert.equal(await stored(slug), 0);
  });
});
