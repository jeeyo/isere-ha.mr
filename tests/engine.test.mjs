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

  // app/go.html, the page at /v1/ that a short link opens: it asks /v1/expand where the
  // payload goes (here answered by the port itself) and shows it before going there
  const page = fs.readFileSync(path.join(ROOT, 'app/go.html'), 'utf8');
  const script = /<script>([\s\S]*?)<\/script>/.exec(page)[1];
  const openHash = async (hash, pathname = '/v1/', answer) => {
    const els = {};
    const el = (id) => (els[id] ??= { hidden: false, textContent: '', href: '', focused: false, focus() { this.focused = true; } });
    const asked = [];
    const fetch = async (url) => {
      asked.push(url);
      if (answer) return answer;
      try {
        const target = decompress(decodeURIComponent(url.slice(url.indexOf('?') + 1)));
        return { ok: true, status: 200, text: async () => `${target}\n` };
      } catch (e) {
        return { ok: false, status: 400, text: async () => `not a short link: ${e.message}\n` };
      }
    };
    await vm.runInNewContext(script, {
      location: { hash, pathname },
      document: { getElementById: el },
      fetch, decodeURIComponent, encodeURIComponent,
    });
    const shown = ['loading', 'ask', 'bad', 'empty'].filter((id) => !el(id).hidden);
    return { asked, shown, el };
  };

  it('shows where /v1/#<payload> goes, asked of /v1/expand, before going (app/go.html)', async () => {
    for (const v of vectors) {
      const r = await openHash('#' + v.payload);
      assert.deepEqual(r.asked, [`/v1/expand?${encodeURIComponent(v.payload)}`], v.link);
      assert.deepEqual(r.shown, ['ask'], v.link);
      assert.equal(r.el('to').textContent, v.expands, v.link);
      assert.equal(r.el('go').href, v.expands, v.link);
      assert.equal(r.el('host').textContent, new URL(v.expands).host, v.link);
      assert.ok(r.el('go').focused, v.link);
      // a browser may percent-encode some of ha.mr's characters in the address bar
      assert.deepEqual((await openHash('#' + encodeURI(v.payload))).asked, r.asked, v.link);
      // jeee.you/v1#<payload>, without the slash, asks the same
      assert.deepEqual((await openHash('#' + v.payload, '/v1')).asked, r.asked, v.link);
    }
    const empty = await openHash('');
    assert.deepEqual(empty.asked, []);
    assert.deepEqual(empty.shown, ['empty']);
    const bad = await openHash('#zz', '/v1/', { ok: false, status: 400, text: async () => 'not a short link: no code matches\n' });
    assert.deepEqual(bad.shown, ['bad']);
    assert.match(bad.el('why').textContent, /not a jeee\.you short link/);
    // never a link to anything but http(s), whatever the answer
    const odd = await openHash('#x', '/v1/', { ok: true, status: 200, text: async () => 'javascript:alert(1)\n' });
    assert.deepEqual(odd.shown, ['bad']);
    assert.equal(odd.el('go').href, '');
  });
});
