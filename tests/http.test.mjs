// The app over HTTP, against a running server: the Linux build or a board.
//   ISERE_URL=http://127.0.0.1:8080 node --test tests/http.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.ISERE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const vectors = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/vectors.json'), 'utf8'));
const hamr = await import('../third_party/ha.mr/compress.js');
const { HA_MR } = await import('../site/hamr-link.js');
const get = (p, init) => fetch(BASE + p, { redirect: 'manual', ...init });

describe(`ha.mr over HTTP (${BASE})`, () => {
  it('serves the #-link page at /, and the dictionaries as they are', async () => {
    const root = await get('/');
    assert.equal(root.status, 200);
    assert.match(root.headers.get('content-type'), /text\/html/);
    assert.match(await root.text(), /location\.replace\('\/\?'/);
    assert.equal((await get('/index.js')).status, 404);
    const r = await get('/tld.bin');
    assert.equal(r.status, 200);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), fs.readFileSync(path.join(ROOT, 'app/tld.bin')));
  });

  for (const v of vectors) {
    it(`shortens and expands ${v.link}`, async () => {
      const s = await get(`/shorten?format=json&url=${encodeURIComponent(v.link)}`);
      assert.equal(s.status, 200, await s.clone().text());
      const body = await s.json();
      assert.equal(body.payload, v.payload);
      assert.equal(body.expands, v.expands);
      assert.equal(body.short, `${new URL(BASE).origin}/?${v.payload}`);
      assert.equal(body.hash_short, `${new URL(BASE).origin}/#${hamr.compress(v.link, HA_MR)}`);
      assert.equal(body.hamr, `https://ha.mr#${hamr.compress(v.link, HA_MR)}`);

      const r = await get(`/?${v.payload}`);
      assert.equal(r.status, 302);
      assert.equal(r.headers.get('location'), v.expands);
    });
  }

  it('shortens a POSTed link to plain text', async () => {
    const r = await get('/shorten', { method: 'POST', body: 'https://github.com/p2r3/ha.mr\n' });
    assert.equal(r.status, 200);
    assert.equal((await r.text()).trim(), `${new URL(BASE).origin}/?${vectors[0].payload}`);
  });

  it('lets any origin call /shorten (CORS), including a preflight', async () => {
    const r = await get(`/shorten?format=json&url=${encodeURIComponent(vectors[0].link)}`, { headers: { origin: 'https://example.org' } });
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    const p = await get('/shorten', { method: 'OPTIONS', headers: { origin: 'https://example.org', 'access-control-request-method': 'POST' } });
    assert.equal(p.status, 204);
    assert.equal(p.headers.get('access-control-allow-origin'), '*');
    assert.match(p.headers.get('access-control-allow-methods'), /POST/);
  });

  it('builds short links from the forwarded scheme and host behind a proxy', async () => {
    const r = await get(`/shorten?url=${encodeURIComponent(vectors[0].link)}`, {
      headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'short.example' },
    });
    assert.equal((await r.text()).trim(), `https://short.example/?${vectors[0].payload}`);
  });

  it('refuses links and payloads too long to handle without starving the board', async () => {
    const long = 'https://example.com/' + 'a'.repeat(300);
    const r = await get(`/shorten?url=${encodeURIComponent(long)}`);
    assert.equal(r.status, 414);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.equal((await get('/?' + 'a'.repeat(400))).status, 414);
  });

  it('answers 400 for links it cannot shorten and payloads it cannot expand', async () => {
    assert.equal((await get('/shorten')).status, 400);
    assert.equal((await get(`/shorten?url=${encodeURIComponent('ftp://example.com/')}`)).status, 400);
    assert.equal((await get(`/shorten?url=${encodeURIComponent('https://u:p@example.com/')}`)).status, 400);
    assert.equal((await get('/?not$valid')).status, 400);
    assert.equal((await get('/shorten', { method: 'PUT', body: 'x' })).status, 405);
  });
});
