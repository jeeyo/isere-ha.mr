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

const { compress, decompress, parseLink, respell, LinkError } = await import('../app/hamr.js');
const hamr = await import('../third_party/ha.mr/compress.js');
const { HA_MR, hamrPayload, hamrLink } = await import('../site/hamr-link.js');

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
    assert.throws(() => decompress('abc$'), LinkError);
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

// The page shows each short link on ha.mr too (site/hamr-link.js): the same number, spelled in
// ha.mr's alphabet. It must be exactly what ha.mr's own code makes of the link, and expand back.
describe('the same links on ha.mr', () => {
  for (const v of vectors) {
    it(`respells ${v.payload} as ha.mr would`, () => {
      const theirs = hamrPayload(v.payload);
      assert.equal(theirs, hamr.compress(v.link, HA_MR));
      assert.equal(hamr.decompress(theirs, HA_MR), v.expands);
    });
  }

  it('respells on the board (app/hamr.js) as ha.mr spells', () => {
    for (const v of vectors) assert.equal(respell(v.payload), hamr.compress(v.link, HA_MR), v.link);
  });

  // app/hash.html, the page at / that turns https://jeee.you/#<ha.mr spelling> into /?<ours>
  const page = fs.readFileSync(path.join(ROOT, 'app/hash.html'), 'utf8');
  const script = /<script>([\s\S]*?)<\/script>/.exec(page)[1];
  const openHash = (hash) => {
    const result = { to: null, text: '' };
    const msg = { set textContent(t) { result.text = t; }, set innerHTML(t) { result.text = t; } };
    vm.runInNewContext(script, {
      location: { hash, replace: (to) => { result.to = to; } },
      document: { getElementById: () => msg },
      BigInt, decodeURIComponent,
    });
    return result;
  };

  it('opens /#<ha.mr spelling> as /?<ours> in the browser (app/hash.html)', () => {
    for (const v of vectors) {
      assert.equal(openHash('#' + hamr.compress(v.link, HA_MR)).to, `/?${v.payload}`, v.link);
    }
    assert.equal(openHash('').to, null);
    assert.equal(openHash('#bad\u00e9').to, null);
    assert.match(openHash('#bad\u00e9').text, /not a short link/);
  });

  it('builds ha.mr links the way ha.mr does', () => {
    const v = vectors.find((x) => x.link === 'https://github.com/p2r3/ha.mr') || vectors[0];
    assert.equal(hamrLink(v.payload), `https://ha.mr#${hamr.compress(v.link, HA_MR)}`);
  });
});
