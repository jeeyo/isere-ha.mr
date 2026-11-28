// ha.mr's Huffman dictionaries, read from flash. tools/gen-dicts.mjs builds the assets and
// documents their format. A lookup reads a few bytes at a time (a binary search), so the
// 3,600 TLD and SLD entries never sit in the JS heap; the two small character tables are
// loaded into Maps once, because they are consulted for every character of a link.

function u16(b, o) { return b[o] | (b[o + 1] << 8) }
function u24(b, o) { return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) }

// the code's bits in the order ha.mr appends them to its number: first character lowest
function reversed(code, len) {
  let r = 0
  for (let i = 0; i < len; i++) r = r * 2 + ((code >> i) & 1)
  return r
}

export class Dict {
  constructor(name, preload) {
    const a = isere.asset(name)
    if (!a) throw new Error(`asset ${name} is missing`)
    if (a.text(0, 4) !== 'HMR1') throw new Error(`${name} is not a dictionary`)
    const h = a.read(4, 4)
    this.asset = a
    this.n = u16(h, 0)
    this.maxLen = h[2]
    const ls = a.read(8, 2 * (this.maxLen + 2))
    this.lenStart = []
    for (let i = 0; i < this.maxLen + 2; i++) this.lenStart.push(u16(ls, 2 * i))
    const K = 8 + 2 * (this.maxLen + 2)
    const kl = a.read(K, 32)
    // key lengths that occur, longest first
    this.keyLengths = []
    for (let len = 255; len >= 0; len--) if (kl[len >> 3] & (1 << (len & 7))) this.keyLengths.push(len)
    this.E = K + 32
    this.D = this.E + 8 * this.n
    this.P = this.D + 6 * this.n
    this.byKey = null
    this.byCode = null
    if (preload) this.preload()
  }

  preload() {
    const byKey = new Map()
    const byCode = new Map()
    const entries = this.asset.read(this.E, 8 * this.n)
    const pool = this.asset.text(this.P)
    for (let i = 0; i < this.n; i++) {
      const o = 8 * i
      const key = pool.substr(u24(entries, o), entries[o + 3])
      const e = { key, code: u24(entries, o + 4), codeLen: entries[o + 7] }
      byKey.set(key, e)
      byCode.set(e.codeLen * 0x1000000 + e.code, key)
    }
    this.byKey = byKey
    this.byCode = byCode
  }

  entry(i) {
    const b = this.asset.read(this.E + 8 * i, 8)
    return { off: u24(b, 0), len: b[3], code: u24(b, 4), codeLen: b[7] }
  }

  key(e) { return e.len ? this.asset.text(this.P + e.off, e.len) : '' }

  // the entry for `key`, or null
  find(key) {
    if (this.byKey) return this.byKey.get(key) || null
    let lo = 0
    let hi = this.n - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const e = this.entry(mid)
      const k = this.key(e)
      if (k === key) return e
      if (k < key) lo = mid + 1
      else hi = mid - 1
    }
    return null
  }

  has(key) { return this.find(key) !== null }

  // the longest key that `s` ends with, or '' (ha.mr: the first of its keys sorted by
  // length that s.endsWith(); two keys of one length can't both end s)
  longestSuffix(s) {
    for (const len of this.keyLengths) {
      if (len === 0 || len > s.length) continue
      const tail = s.slice(s.length - len)
      if (this.find(tail)) return tail
    }
    return ''
  }

  // ha.mr's huffmanEncode(number, dict[key])
  encode(number, key) {
    const e = this.find(key)
    if (!e) throw new RangeError(`cannot encode ${JSON.stringify(key)}`)
    return (number << BigInt(e.codeLen)) + BigInt(reversed(e.code, e.codeLen))
  }

  // ha.mr's huffmanDecode(number, lookup): { newNumber, digit }
  decode(number) {
    const low = Number(number & 0xffffffn)
    let code = 0
    for (let len = 1; len <= this.maxLen; len++) {
      code = code * 2 + ((low >> (len - 1)) & 1)
      const key = this.lookupCode(code, len)
      if (key !== null) return { newNumber: number >> BigInt(len), digit: key }
    }
    throw new RangeError('no code matches')
  }

  lookupCode(code, len) {
    if (this.byCode) {
      const key = this.byCode.get(len * 0x1000000 + code)
      return key === undefined ? null : key
    }
    let lo = this.lenStart[len]
    let hi = this.lenStart[len + 1] - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const r = this.asset.read(this.D + 6 * mid, 6)
      const c = r[0] | (r[1] << 8) | (r[2] << 16) | (r[3] << 24)
      if (c === code) return this.key(this.entry(u16(r, 4)))
      if (c < code) lo = mid + 1
      else hi = mid - 1
    }
    return null
  }
}
