// Golden test vectors from ha.mr's own engine (third_party/ha.mr/compress.js, run by Node
// with a real WHATWG URL): what each link compresses to in ha.mr's ASCII alphabet (exactly
// what https://ha.mr makes), and what that payload expands back to. The port in app/ must
// produce exactly these.
//
//   node tools/gen-vectors.mjs           write tests/vectors.json
//   node tools/gen-vectors.mjs --check   fail if it is out of date
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compress, decompress } from '../third_party/ha.mr/compress.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tests/vectors.json');
// ha.mr's (github.com/p2r3/ha.mr, docs/alphabets.js, outputAlphabetASCII)
const HA_MR_ASCII = "!#$&'()*+,-./0123456789:;=?~@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]_abcdefghijklmnopqrstuvwxyz".split('');

const LINKS = [
  // known second-level domains and TLDs
  'https://github.com/p2r3/ha.mr',
  'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://youtu.be/dQw4w9WgXcQ',
  'https://en.wikipedia.org/wiki/Huffman_coding',
  'https://www.reddit.com/r/programming/comments/abc123/some_title/',
  'https://news.ycombinator.com/item?id=12345678',
  'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit',
  'https://images.wikia.com/x.png',
  'http://imgflip.com/i/abc',
  // subdomains, www, protocols, ports, trailing slashes, index files
  'http://example.com',
  'example.com',
  'EXAMPLE.COM/Path',
  'https://www.example.com/',
  'https://api.v2.example.com/users/42/',
  'http://example.com:8080/x',
  'http://example.com:80/default-port',
  'https://example.com:443/',
  'https://example.com:8443',
  'http://example.com/index.html',
  'http://example.com/docs/index.php',
  'http://example.com/a/./b/../c',
  // unknown TLDs and hosts without one
  'http://localhost:3000/api',
  'http://my-router/',
  'https://foo.zzzz/bar',
  'http://10.0.0.109:8080/__version',
  'http://[2001:db8::1]:8080/path',
  'http://[::1]/',
  // queries, fragments, escapes
  'https://example.com/search?q=hello+world&lang=en',
  'https://example.com/?a',
  'https://example.com/?a=1&b=&c',
  'https://example.com/page#section-2',
  'https://example.com/#top',
  'https://example.com/p?x=1#frag',
  'https://example.com/%E4%BD%A0%E5%A5%BD',
  'https://example.com/a%2Fb?u=http%3A%2F%2Fx.y',
  'https://example.com/~user/file.txt',
  'https://example.com/hello world',
  'https://example.com/caf%C3%A9?q=na%C3%AFve',
  'https://example.com/UPPER/lower/123/MiXeD_09-xyz',
  "https://example.com/!$&'()*+,;=:@",
  // long and query-heavy
  'https://www.amazon.com/Some-Product-Name-Here/dp/B08N5WRWNW/ref=sr_1_3?crid=2M096C61O4MLT&keywords=usb+c+cable&qid=1700000000&sprefix=usb+c%2Caps%2C150&sr=8-3',
  'https://example.org/a/b/c/d/e/f/g/h/i/j/k/l/m/n/o/p/q/r/s/t/u/v/w/x/y/z',
];

const vectors = LINKS.map((link) => {
  const payload = compress(link, HA_MR_ASCII);
  return { link, payload, expands: decompress(payload, HA_MR_ASCII) };
});
const json = JSON.stringify(vectors, null, 2) + '\n';

if (process.argv.includes('--check')) {
  if (!fs.existsSync(OUT) || fs.readFileSync(OUT, 'utf8') !== json) {
    console.error('tests/vectors.json is out of date: run node tools/gen-vectors.mjs');
    process.exit(1);
  }
} else {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, json);
  for (const v of vectors) console.log(`${v.payload.padEnd(40)} ${v.link}${v.expands === v.link ? '' : `  ->  ${v.expands}`}`);
}
