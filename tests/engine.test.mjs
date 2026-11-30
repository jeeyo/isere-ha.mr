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

  // app/ha.mr/index.html, the page at /ha.mr/: with #<payload> it asks /ha.mr/expand where the
  // link goes (here answered by the port itself) and shows it before going there; without one
  // it makes short links with /ha.mr/shorten (answered by the port too)
  const page = fs.readFileSync(path.join(ROOT, 'app/ha.mr/index.html'), 'utf8');
  const script = /<script>([\s\S]*?)<\/script>/.exec(page)[1];
  const load = async (hash, answer) => {
    const els = {};
    const listeners = {};
    const el = (id) => (els[id] ??= {
      hidden: false, textContent: '', href: '', value: '', disabled: false, focused: false,
      focus() { this.focused = true; },
      addEventListener(type, fn) { listeners[`${id}:${type}`] = fn; },
    });
    const asked = [];
    const fetch = async (url) => {
      asked.push(url);
      if (answer) return answer;
      const query = url.slice(url.indexOf('?') + 1);
      try {
        const body = url.startsWith('/ha.mr/shorten?')
          ? `https://jeee.you/ha.mr#${compress(new URLSearchParams(query).get('url'))}`
          : decompress(decodeURIComponent(query));
        return { ok: true, status: 200, text: async () => `${body}\n` };
      } catch (e) {
        return { ok: false, status: 400, text: async () => `not a short link: ${e.message}\n` };
      }
    };
    const classes = new Set();
    const shown = await vm.runInNewContext(script, {
      location: { hash },
      document: {
        getElementById: el,
        querySelectorAll: () => [],
        body: { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } },
      },
      window: { addEventListener(type, fn) { listeners[`window:${type}`] = fn; } },
      fetch, decodeURIComponent, encodeURIComponent, URLSearchParams,
    });
    const state = () => ['loading', 'ask', 'bad'].filter((id) => !el(id).hidden);
    return { asked, el, listeners, classes, state, shown };
  };

  it('opens /ha.mr#<payload>: asks /ha.mr/expand where it goes and shows it before going (app/ha.mr/index.html)', async () => {
    for (const v of vectors) {
      const r = await load('#' + v.payload);
      assert.deepEqual(r.asked, [`/ha.mr/expand?${encodeURIComponent(v.payload)}`], v.link);
      assert.ok(r.el('make').hidden && !r.el('open').hidden && r.classes.has('opening'), v.link);
      assert.deepEqual(r.state(), ['ask'], v.link);
      assert.equal(r.el('to').textContent, v.expands, v.link);
      assert.equal(r.el('go').href, v.expands, v.link);
      assert.ok(r.el('go').focused, v.link);
      // a browser may percent-encode some of ha.mr's characters in the address bar
      assert.deepEqual((await load('#' + encodeURI(v.payload))).asked, r.asked, v.link);
    }
    const bad = await load('#zz', { ok: false, status: 400, text: async () => 'not a short link: no code matches\n' });
    assert.deepEqual(bad.state(), ['bad']);
    assert.match(bad.el('why').textContent, /not a jeee\.you short link/);
    // never a link to anything but http(s), whatever the answer
    const odd = await load('#x', { ok: true, status: 200, text: async () => 'javascript:alert(1)\n' });
    assert.deepEqual(odd.state(), ['bad']);
    assert.equal(odd.el('go').href, '');
  });

  it('makes short links at /ha.mr/ with no payload, and opens one when the # changes (app/ha.mr/index.html)', async () => {
    const r = await load('');
    assert.deepEqual(r.asked, []);
    assert.ok(!r.el('make').hidden && r.el('open').hidden && !r.classes.has('opening'));
    const v = vectors[0];
    r.el('url').value = v.link.replace(/^https:\/\//, '');
    await r.listeners['form:submit']({ preventDefault() {} });
    assert.deepEqual(r.asked, [`/ha.mr/shorten?url=${encodeURIComponent(v.link)}`]);
    assert.equal(r.el('short').textContent, `https://jeee.you/ha.mr#${v.payload}`);
    assert.equal(r.el('hamr').href, `https://ha.mr#${v.payload}`);
    assert.equal(r.el('warn-link').textContent, `https://jeee.you/ha.mr#${v.payload}`);
    assert.match(r.el('short-pct').textContent, /^\d+% (shorter|longer)$|^same length$/);
    assert.ok(!r.el('result').hidden);
    assert.equal(r.el('error').textContent, '');
    assert.ok(r.listeners['window:hashchange'], 'listens for the # changing');
  });
});
