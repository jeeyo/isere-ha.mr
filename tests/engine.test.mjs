// The ported engine (app/hamr.js) run directly in Node, against ha.mr's own results
// (tests/vectors.json). A stand-in for isère's isere.asset() reads app/*.bin from disk.
// The same vectors run against a live server, Linux or board, in tests/http.test.mjs.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const vectors = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/vectors.json'), 'utf8'));

globalThis.isere = {
  asset(name) {
    const file = path.join(ROOT, 'app', name);
    if (!fs.existsSync(file)) return null;
    const bytes = new Uint8Array(fs.readFileSync(file));
    const read = (offset = 0, length = bytes.length - offset) => {
      if (offset < 0 || length < 0 || offset + length > bytes.length) throw new RangeError('out of range');
      return bytes.slice(offset, offset + length);
    };
    return { name, byteLength: bytes.length, read, text: (o, l) => new TextDecoder().decode(read(o, l)) };
  },
};

const { compress, decompress, parseLink, HA_MR_ASCII, LinkError } = await import('../app/hamr.js');
const hamr = await import('../third_party/ha.mr/compress.js');

describe('engine (Node)', () => {
  for (const v of vectors) {
    it(`compresses ${v.link}`, () => {
      assert.equal(compress(v.link), v.payload);
    });
    it(`expands ${v.payload}`, () => {
      assert.equal(decompress(v.payload), v.expands);
    });
  }

  it('refuses what ha.mr refuses', () => {
    for (const link of ['ftp://example.com/x', 'https://user:pw@example.com/', 'javascript:alert(1)', 'https://exa_mple.com/', 'https://例え.jp/', 'http://example.com:99999/', '']) {
      assert.throws(() => compress(link), LinkError, link);
    }
  });

  it('refuses payloads outside the alphabet', () => {
    for (const bad of ['abc{', 'a b', 'abc%', 'é']) assert.throws(() => decompress(bad), LinkError, bad);
  });

  it('parses like a WHATWG URL for http(s)', () => {
    for (const v of vectors) {
      const ours = parseLink(v.link);
      const url = new URL(/^[a-z]+:\/\//i.test(v.link) ? v.link : `http://${v.link}`);
      assert.deepEqual(
        { ...ours, pathname: decodeURI(ours.pathname), search: decodeURI(ours.search) },
        { protocol: url.protocol, hostname: url.hostname, port: url.port, pathname: decodeURI(url.pathname), search: decodeURI(url.search), hash: url.hash },
        v.link,
      );
    }
  });
});

// A short link's payload is ha.mr's: what ha.mr's own code makes of the link, which ha.mr
// expands back. tests/vectors.json comes from that code too; this checks it directly.
describe('the same links as ha.mr', () => {
  it('compresses to exactly ha.mr\'s payload, which ha.mr expands back', () => {
    for (const v of vectors) {
      assert.equal(compress(v.link), hamr.compress(v.link, HA_MR_ASCII), v.link);
      assert.equal(hamr.decompress(compress(v.link), HA_MR_ASCII), v.expands, v.link);
    }
  });

  // app/hash.html, the page at / that sends https://jeee.you/#<payload> on as /?<encoded>
  const page = fs.readFileSync(path.join(ROOT, 'app/hash.html'), 'utf8');
  const script = /<script>([\s\S]*?)<\/script>/.exec(page)[1];
  const openHash = (hash, pathname = '/v1/') => {
    const result = { to: null, text: '' };
    const msg = { set innerHTML(t) { result.text = t; } };
    vm.runInNewContext(script, {
      location: { hash, pathname, replace: (to) => { result.to = to; } },
      document: { getElementById: () => msg },
      decodeURIComponent, encodeURIComponent,
    });
    return result;
  };

  it('sends /v1/#<payload> on to the board as /v1/?<encoded payload> (app/hash.html)', () => {
    for (const v of vectors) {
      const to = openHash('#' + v.payload).to;
      assert.equal(to, `/v1/?${encodeURIComponent(v.payload)}`, v.link);
      assert.equal(decompress(decodeURIComponent(to.slice('/v1/?'.length))), v.expands, v.link);
      // a browser may percent-encode some of ha.mr's characters in the address bar
      assert.equal(openHash('#' + encodeURI(v.payload)).to, to, v.link);
      // jeee.you/v1#<payload>, without the slash, goes to the same place
      assert.equal(openHash('#' + v.payload, '/v1').to, to, v.link);
    }
    assert.equal(openHash('').to, null);
    assert.match(openHash('').text, /Make one/);
  });
});
