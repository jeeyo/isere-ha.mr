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
const get = (p, init) => fetch(BASE + p, { redirect: 'manual', ...init });

describe(`ha.mr over HTTP (${BASE})`, () => {
  it('has no front page, and serves the dictionaries as they are', async () => {
    assert.equal((await get('/')).status, 404);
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

  it('answers 400 for links it cannot shorten and payloads it cannot expand', async () => {
    assert.equal((await get('/shorten')).status, 400);
    assert.equal((await get(`/shorten?url=${encodeURIComponent('ftp://example.com/')}`)).status, 400);
    assert.equal((await get(`/shorten?url=${encodeURIComponent('https://u:p@example.com/')}`)).status, 400);
    assert.equal((await get('/?not$valid')).status, 400);
    assert.equal((await get('/shorten', { method: 'PUT', body: 'x' })).status, 405);
  });
});
