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
  it('serves the page at / and /index.html, and the dictionaries', async () => {
    for (const p of ['/', '/index.html', '/?anything']) {
      const page = await get(p);
      assert.equal(page.status, 200, p);
      assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8', p);
      assert.equal(await page.text(), fs.readFileSync(path.join(ROOT, 'app/index.html'), 'utf8'), p);
    }
    assert.equal((await get('/v1/')).status, 404);
    assert.equal((await get('/index.js')).status, 404);
    const r = await get('/tld.bin');
    assert.equal(r.status, 200);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), fs.readFileSync(path.join(ROOT, 'app/tld.bin')));
  });

  for (const v of vectors) {
    it(`shortens and expands ${v.link}`, async () => {
      const s = await get(`/shorten?url=${encodeURIComponent(v.link)}`);
      assert.equal(s.status, 200, await s.clone().text());
      assert.match(s.headers.get('content-type'), /text\/plain/);
      assert.equal(await s.text(), `${new URL(BASE).origin}/#${v.payload}\n`);

      // what app/index.html asks for /#<payload>
      const e = await get(`/expand?${encodeURIComponent(v.payload)}`);
      assert.equal(e.status, 200);
      assert.match(e.headers.get('content-type'), /text\/plain/);
      assert.equal(await e.text(), `${v.expands}\n`);
    });
  }

  it('shortens a POSTed link to plain text', async () => {
    const r = await get('/shorten', { method: 'POST', body: 'https://github.com/p2r3/ha.mr\n' });
    assert.equal(r.status, 200);
    assert.equal((await r.text()).trim(), `${new URL(BASE).origin}/#${vectors[0].payload}`);
  });

  it('lets any origin call /shorten (CORS), including a preflight', async () => {
    const r = await get(`/shorten?url=${encodeURIComponent(vectors[0].link)}`, { headers: { origin: 'https://example.org' } });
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
    assert.equal((await r.text()).trim(), `https://short.example/#${vectors[0].payload}`);
  });

  it('refuses links and payloads too long to handle without starving the board', async () => {
    const long = 'https://example.com/' + 'a'.repeat(300);
    const r = await get(`/shorten?url=${encodeURIComponent(long)}`);
    assert.equal(r.status, 414);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.equal((await get('/expand?' + 'a'.repeat(400))).status, 414);
  });

  it('answers 400 for a payload that is not a short link (not UTF-8), and for none', async () => {
    assert.equal((await get('/expand?%E0')).status, 400);
    assert.equal((await get('/expand')).status, 400);
  });

  it('answers 400 for links it cannot shorten and payloads it cannot expand', async () => {
    assert.equal((await get('/shorten')).status, 400);
    assert.equal((await get(`/shorten?url=${encodeURIComponent('ftp://example.com/')}`)).status, 400);
    assert.equal((await get(`/shorten?url=${encodeURIComponent('https://u:p@example.com/')}`)).status, 400);
    assert.equal((await get('/expand?not%7Bvalid')).status, 400);
    assert.equal((await get('/expand?%E0%A4%A')).status, 400);
    assert.equal((await get('/shorten', { method: 'PUT', body: 'x' })).status, 405);
  });
});
