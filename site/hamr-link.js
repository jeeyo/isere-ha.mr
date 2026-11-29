// The same short link on ha.mr itself. A jeee.you payload is ha.mr's number spelled in the
// 66 characters a URL never escapes (app/hamr.js, PATH_SAFE); ha.mr spells that number in
// its own ASCII alphabet after a # (https://ha.mr#<payload>). Respelling it gives exactly
// the link ha.mr makes; tests/engine.test.mjs checks that against ha.mr's compress() for
// every link in tests/vectors.json.

// jeee.you's alphabet (app/hamr.js, PATH_SAFE)
export const JEEE_YOU = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'.split('')
// ha.mr's (github.com/p2r3/ha.mr, docs/alphabets.js, outputAlphabetASCII)
export const HA_MR = "!#$&'()*+,-./0123456789:;=?~@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]_abcdefghijklmnopqrstuvwxyz".split('')

// ha.mr's bijective numeration: digits are 1-based, least significant first
function toNumber(string, alphabet) {
  const size = BigInt(alphabet.length)
  let number = 0n
  for (let i = string.length - 1; i >= 0; i--) {
    const digit = alphabet.indexOf(string[i])
    if (digit < 0) throw new Error(`invalid character ${JSON.stringify(string[i])}`)
    number = number * size + BigInt(digit) + 1n
  }
  return number
}

function toString(number, alphabet) {
  const size = BigInt(alphabet.length)
  let string = ''
  while (number > 0n) {
    number--
    string += alphabet[Number(number % size)]
    number /= size
  }
  return string
}

// a jeee.you payload in ha.mr's spelling
export function hamrPayload(payload) {
  return toString(toNumber(payload, JEEE_YOU), HA_MR)
}

// the ha.mr link for a jeee.you payload
export function hamrLink(payload) {
  return `https://ha.mr#${hamrPayload(payload)}`
}
