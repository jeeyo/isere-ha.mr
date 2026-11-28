// Turns ha.mr's Huffman dictionaries (third_party/ha.mr/compress.js) into the binary assets
// app/tld.bin, app/sld.bin, app/domain.bin and app/path.bin, which the firmware reads from
// flash a few bytes at a time instead of holding ~600 KB of JS objects in a 96 KB heap.
//
//   node tools/gen-dicts.mjs           write the assets
//   node tools/gen-dicts.mjs --check   fail if the committed assets are out of date
//
// Format (all integers little-endian), read by app/dict.js:
//
//   0   "HMR1"
//   4   u16 N                 number of entries
//   6   u8  maxLen            longest code, in bits
//   7   u8  0
//   8   u16 lenStart[maxLen + 2]   decode records with codes of length L are
//                                  lenStart[L] .. lenStart[L + 1] - 1
//   K   u8 keyLengths[32]     bit L set if some key is L bytes long (K = 8 + 2 * (maxLen + 2))
//   E   entries, sorted by key (byte order), 8 bytes each:
//         u24 key offset in the pool, u8 key length, u24 code, u8 code length
//   D   decode records, sorted by (code length, code), 6 bytes each:
//         u32 code, u16 entry index
//   P   key pool (ASCII)
//
// with E = K + 32, D = E + 8 * N, P = D + 6 * N. A code is its "0"/"1"
// string read as a binary number, first character most significant: the order in which
// ha.mr's decoder takes bits off the low end of its number.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = path.join(ROOT, 'third_party/ha.mr/compress.js');
const DICTS = { tld: 'tldEncode', sld: 'sldEncode', domain: 'domainEncode', path: 'pathEncode' };

export function readDictionaries(file = SOURCE) {
  const src = fs.readFileSync(file, 'utf8');
  const out = {};
  for (const [name, variable] of Object.entries(DICTS)) {
    const m = new RegExp(`^const ${variable} = (\\{.*\\});$`, 'm').exec(src);
    if (!m) throw new Error(`${variable} not found in ${file}`);
    out[name] = JSON.parse(m[1]);
  }
  return out;
}

export function encodeDictionary(dict) {
  const keys = Object.keys(dict).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const n = keys.length;
  if (n > 0xffff) throw new Error('too many entries');
  const maxLen = Math.max(...keys.map((k) => dict[k].length));
  if (maxLen > 24) throw new Error('code longer than 24 bits');

  const pool = [];
  let poolLen = 0;
  const entries = keys.map((key, index) => {
    const bytes = Buffer.from(key, 'ascii');
    if (bytes.toString('ascii') !== key || bytes.length > 255) throw new Error(`unusable key ${JSON.stringify(key)}`);
    const code = dict[key];
    if (!/^[01]+$/.test(code)) throw new Error(`bad code for ${key}`);
    const e = { key, index, off: poolLen, len: bytes.length, code: parseInt(code, 2), codeLen: code.length };
    pool.push(bytes);
    poolLen += bytes.length;
    return e;
  });
  if (poolLen > 0xffffff) throw new Error('key pool too large');

  const byCode = [...entries].sort((a, b) => a.codeLen - b.codeLen || a.code - b.code);
  const lenStart = new Array(maxLen + 2).fill(0);
  for (let len = 0; len <= maxLen + 1; len++) {
    const i = byCode.findIndex((e) => e.codeLen >= len);
    lenStart[len] = i < 0 ? n : i;
  }

  const K = 8 + 2 * (maxLen + 2);
  const E = K + 32;
  const D = E + 8 * n;
  const P = D + 6 * n;
  const buf = Buffer.alloc(P + poolLen);
  buf.write('HMR1', 0, 'ascii');
  buf.writeUInt16LE(n, 4);
  buf.writeUInt8(maxLen, 6);
  lenStart.forEach((v, i) => buf.writeUInt16LE(v, 8 + 2 * i));
  for (const e of entries) buf[K + (e.len >> 3)] |= 1 << (e.len & 7);
  for (const e of entries) {
    const o = E + 8 * e.index;
    buf.writeUIntLE(e.off, o, 3);
    buf.writeUInt8(e.len, o + 3);
    buf.writeUIntLE(e.code, o + 4, 3);
    buf.writeUInt8(e.codeLen, o + 7);
  }
  byCode.forEach((e, i) => {
    buf.writeUInt32LE(e.code, D + 6 * i);
    buf.writeUInt16LE(e.index, D + 6 * i + 4);
  });
  Buffer.concat(pool).copy(buf, P);
  return buf;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const check = process.argv.includes('--check');
  const dicts = readDictionaries();
  let stale = 0;
  for (const name of Object.keys(DICTS)) {
    const file = path.join(ROOT, 'app', `${name}.bin`);
    const buf = encodeDictionary(dicts[name]);
    if (check) {
      if (!fs.existsSync(file) || !fs.readFileSync(file).equals(buf)) {
        console.error(`${path.relative(ROOT, file)} is out of date: run node tools/gen-dicts.mjs`);
        stale++;
      }
    } else {
      fs.writeFileSync(file, buf);
      console.log(`${path.relative(ROOT, file)}: ${Object.keys(dicts[name]).length} entries, ${buf.length} bytes`);
    }
  }
  process.exit(stale ? 1 : 0);
}
