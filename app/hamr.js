// ha.mr's link compressor (https://github.com/p2r3/ha.mr, MIT licence, see
// third_party/ha.mr/LICENSE), ported to isère. The algorithm and its bit layout are
// ha.mr's own, unchanged, so a link compresses to the same number ha.mr would make; what
// changed is where the dictionaries live (flash, see dict.js) and how a link is parsed:
// isère's URL is minimal, so parseLink() below does what ha.mr gets from a browser's URL,
// and refuses what ha.mr's page refuses (other protocols, credentials).
import { Dict } from './dict.js'

const VERSION = 0

// Growing subcategories of the full URL alphabet (ha.mr's, unchanged)
const subalphabets = [
  '0123456789-_',
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ-_',
  'abcdefghijklmnopqrstuvwxyz-_',
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_',
  'abcdefghijklmnopqrstuvwxyz0123456789-_',
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_',
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_',
  "!#$&'()*+,-.0123456789:;=?~@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]_abcdefghijklmnopqrstuvwxyz%",
]

// The output alphabet: the 66 characters a URL never needs escaped, so a payload can sit
// in a query string (`/?<payload>`) where a server sees it. ha.mr's own ASCII alphabet
// includes # and ?, which work only after the # of its links, where no server looks.
export const PATH_SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'.split('')

// ha.mr's own ASCII alphabet (github.com/p2r3/ha.mr, docs/alphabets.js), for links after a #
export const HA_MR_ASCII = "!#$&'()*+,-./0123456789:;=?~@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]_abcdefghijklmnopqrstuvwxyz".split('')

// the dictionaries, opened on first use
let dicts = null
function d() {
  if (dicts === null) {
    dicts = {
      tld: new Dict('tld.bin'),
      sld: new Dict('sld.bin'),
      domain: new Dict('domain.bin', true),
      path: new Dict('path.bin', true),
    }
  }
  return dicts
}

export class LinkError extends Error {}

// ------------------------------------------------------------------ parsing

const DEFAULT_PORTS = { 'http:': '80', 'https:': '443' }

// removes . and .. path segments, as a WHATWG URL parser does
function removeDotSegments(path) {
  const out = []
  const segments = path.split('/')
  for (let i = 1; i < segments.length; i++) {
    const s = segments[i]
    const last = i === segments.length - 1
    if (s === '.' || s === '..') {
      if (s === '..' && out.length) out.pop()
      if (last) out.push('')
    } else {
      out.push(s)
    }
  }
  return '/' + out.join('/')
}

// What compress() needs of a link: { protocol, hostname, port, pathname, search, hash },
// as a WHATWG URL reports them for an http(s) link (host lower-cased, a default port
// dropped, an empty path as /, a lone ? or # as ''). Without a scheme, http:// is assumed,
// as ha.mr does. Throws LinkError for anything else.
export function parseLink(input) {
  let s = String(input).trim().replace(/[\t\n\r]/g, '')
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s)) s = 'http://' + s
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*:)\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/.exec(s)
  if (!m) throw new LinkError('not a link')
  const protocol = m[1].toLowerCase()
  if (!(protocol in DEFAULT_PORTS)) throw new LinkError('only http and https links can be shortened')
  const authority = m[2]
  if (authority.indexOf('@') >= 0) throw new LinkError('links with credentials cannot be shortened')

  let hostname
  let port = ''
  if (authority[0] === '[') {
    const close = authority.indexOf(']')
    if (close < 0) throw new LinkError('bad IPv6 address')
    hostname = authority.slice(0, close + 1).toLowerCase()
    if (!/^\[[0-9a-f:.]+\]$/.test(hostname) || hostname.indexOf(':') < 0) throw new LinkError('bad IPv6 address')
    const rest = authority.slice(close + 1)
    if (rest) {
      if (rest[0] !== ':') throw new LinkError('bad host')
      port = rest.slice(1)
    }
  } else {
    const colon = authority.lastIndexOf(':')
    hostname = (colon >= 0 ? authority.slice(0, colon) : authority).toLowerCase()
    if (colon >= 0) port = authority.slice(colon + 1)
  }
  if (!hostname) throw new LinkError('no host')
  // what ha.mr's domain dictionary can spell (a browser would also punycode a non-ASCII
  // host; isère can't, so such links are refused rather than shortened wrongly)
  if (hostname[0] !== '[' && !/^[a-z0-9.-]+$/.test(hostname)) throw new LinkError('host names may only use a-z, 0-9, . and -')
  if (port) {
    if (!/^[0-9]+$/.test(port) || Number(port) > 65535) throw new LinkError('bad port')
    port = String(Number(port))
    if (port === DEFAULT_PORTS[protocol]) port = ''
  }

  let pathname = m[3] ? removeDotSegments(m[3].replace(/\\/g, '/')) : '/'
  pathname = pathname.replace(/ /g, '%20')
  const search = m[4] && m[4] !== '?' ? m[4].replace(/ /g, '%20') : ''
  const hash = m[5] && m[5] !== '#' ? m[5].replace(/ /g, '%20') : ''
  return { protocol, hostname, port, pathname, search, hash }
}

// --------------------------------------------------- numbers and alphabets

function numberToString(number, alphabet) {
  const alphabetSize = BigInt(alphabet.length)
  let string = ''
  while (number > 0n) {
    number--
    string += alphabet[Number(number % alphabetSize)]
    number /= alphabetSize
  }
  return string
}

function stringToNumber(string, alphabet) {
  const alphabetSize = BigInt(alphabet.length)
  let number = 0n
  // single-character alphabets only (ha.mr's emoji alphabet is not ported)
  for (let i = string.length - 1; i >= 0; i--) {
    const digit = alphabet.indexOf(string[i])
    if (digit < 0) throw new LinkError(`invalid character ${JSON.stringify(string[i])}`)
    number = number * alphabetSize + BigInt(digit) + 1n
  }
  return number
}

// a payload spelled in one alphabet, spelled in another: the number underneath is the same
export function respell(payload, from = PATH_SAFE, to = HA_MR_ASCII) {
  return numberToString(stringToNumber(payload, from), to)
}

// ----------------------------------------------------------------- IPv6

function numberToIPv6(number) {
  const hextets = []
  for (let i = 0; i < 8; i++) {
    hextets.unshift((number & 0xffffn).toString(16))
    number >>= 16n
  }
  let bestStart = -1
  let bestLength = 0
  let start = -1
  for (let i = 0; i <= hextets.length; i++) {
    if (i < hextets.length && hextets[i] === '0') {
      if (start === -1) start = i
    } else if (start !== -1) {
      const length = i - start
      if (length > bestLength && length > 1) {
        bestStart = start
        bestLength = length
      }
      start = -1
    }
  }
  if (bestStart === -1) return hextets.join(':')
  return `${hextets.slice(0, bestStart).join(':')}::${hextets.slice(bestStart + bestLength).join(':')}`
}

function ipv6ToNumber(input) {
  const halves = input.split('::')
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves[1] ? halves[1].split(':') : []
  const missing = 8 - left.length - right.length
  const hextets = [...left, ...Array(missing).fill('0'), ...right]
  let number = 0n
  for (const hextet of hextets) {
    if (!/^[0-9a-f]{0,4}$/.test(hextet)) throw new LinkError('bad IPv6 address')
    number <<= 16n
    number += BigInt(`0x${hextet || '0'}`)
  }
  return number
}

// ------------------------------------------------------------- compress

// ha.mr's compress(): the link as a payload in `alphabet` (not a full link)
export function compress(input, alphabet = PATH_SAFE) {
  const { tld: tldDict, sld: sldDict, domain: domainDict, path: pathDict } = d()
  let number = 1n

  const url = parseLink(input)

  let hostname = url.hostname
  const isIPv6 = hostname.startsWith('[') && hostname.endsWith(']')
  const port = BigInt(url.port)
  const tld = !isIPv6 && hostname.includes('.') && hostname.split('.').at(-1)

  // `tld in tldEncode`, where tld may be false (which no TLD is)
  const knownTLD = tld !== false && tldDict.has(tld)
  if (knownTLD) {
    hostname = hostname.split('.').slice(0, -1).join('.')
  }

  const isHTTPS = url.protocol === 'https:'
  const hasWWW = !isIPv6 && url.hostname.startsWith('www.')
  if (hasWWW) hostname = hostname.slice(4)

  const knownSLD = !isIPv6 ? sldDict.longestSuffix(hostname) : ''
  const subdomain = hostname.slice(0, -knownSLD.length)

  let path = url.pathname

  const hasIndexHTML = path.endsWith('/index.html')
  const hasIndexPHP = path.endsWith('/index.php')
  if (hasIndexHTML) path = path.slice(0, -11)
  else if (hasIndexPHP) path = path.slice(0, -10)

  const pathSegments = path.split('/')
    .filter((c) => c.length)
    .map((c) => ({ type: 'path', value: c }))

  if (pathSegments.length > 0 && !hasIndexHTML && !hasIndexPHP && path.endsWith('/')) {
    pathSegments.push({ type: 'path', value: '' })
  }

  const queryParams = url.search
    ? url.search.slice(1)
      .split('&')
      .flatMap((parameter) => {
        const separatorIndex = parameter.indexOf('=')
        return separatorIndex === -1
          ? [parameter, '']
          : [parameter.slice(0, separatorIndex), parameter.slice(separatorIndex + 1)]
      })
      .map((value) => ({ type: 'query', value }))
    : []
  pathSegments.push(...queryParams)

  if (url.hash && url.hash.length > 1) {
    pathSegments.push({ type: 'hash', value: url.hash.slice(1) })
  }

  const reservedEscape = /(%(?:23|24|26|2B|2C|2F|3A|3B|3D|3F|40))/gi
  for (const segment of pathSegments) {
    try {
      segment.value = segment.value
        .split(reservedEscape)
        .map((part, index) => (index % 2 === 1 ? part : encodeURI(decodeURI(part))))
        .join('')
    } catch (e) {
      throw new LinkError('malformed %-escape in the link')
    }
  }

  let lastSegmentType = pathSegments.length ? pathSegments[pathSegments.length - 1].type : undefined
  let queryParamIndex = 0
  for (let j = pathSegments.length - 1; j >= 0; j--) {
    const segment = pathSegments[j]
    const firstIteration = j === pathSegments.length - 1
    if (!firstIteration && queryParamIndex % 2 !== 1) {
      number <<= 1n
      if (lastSegmentType === 'hash' && segment.type === 'query') {
        number++
      } else if (lastSegmentType === 'hash' && segment.type === 'path') {
        number++
        number <<= 1n
        number++
      } else if (lastSegmentType !== segment.type) {
        number <<= 1n
        number++
      }
      lastSegmentType = segment.type
    }
    if (segment.type === 'query') {
      queryParamIndex++
    }
    let subalphabetIndex = -1
    let subalphabet = null
    for (let i = 0; i < subalphabets.length; i++) {
      if (!Array.from(segment.value).some((c) => !subalphabets[i].includes(c))) {
        subalphabet = subalphabets[i]
        subalphabetIndex = i
        break
      }
    }
    let huffmanNumber = firstIteration ? number : pathDict.encode(number, '#')
    for (let i = segment.value.length - 1; i >= 0; i--) {
      if (segment.value[i - 2] === '%') {
        const byte = parseInt(segment.value.slice(i - 1, i + 1), 16)
        huffmanNumber *= 256n
        huffmanNumber += BigInt(byte)
        huffmanNumber = pathDict.encode(huffmanNumber, '%')
        i -= 2
      } else if (segment.value[i] === '~') {
        // ha.mr's dictionary has no tilde; it is %-encoded instead
        huffmanNumber *= 256n
        huffmanNumber += 126n
        huffmanNumber = pathDict.encode(huffmanNumber, '%')
      } else {
        huffmanNumber = pathDict.encode(huffmanNumber, segment.value[i])
      }
    }
    huffmanNumber *= BigInt(subalphabets.length + 1)
    if (!subalphabet) {
      number = huffmanNumber
      continue
    }
    const subalphabetLength = BigInt(subalphabet.length + 1)
    let subalphabetNumber = firstIteration ? number : number * subalphabetLength
    for (let i = segment.value.length - 1; i >= 0; i--) {
      subalphabetNumber *= subalphabetLength
      subalphabetNumber += BigInt(subalphabet.indexOf(segment.value[i]) + 1)
    }
    subalphabetNumber *= BigInt(subalphabets.length + 1)
    subalphabetNumber += BigInt(subalphabetIndex + 1)
    number = huffmanNumber < subalphabetNumber ? huffmanNumber : subalphabetNumber
  }

  if (pathSegments.length > 0) {
    number *= 3n
    if (pathSegments[0].type === 'query') number += 1n
    else if (pathSegments[0].type === 'hash') number += 2n
  }

  if (isIPv6) {
    const ipv6Number = ipv6ToNumber(hostname.slice(1, -1))
    number <<= 128n
    number += ipv6Number
    number = domainDict.encode(number, 'END')
  } else if (!knownSLD) {
    if (pathSegments.length > 0) number = domainDict.encode(number, 'END')
    for (let i = hostname.length - 1; i >= 0; i--) {
      number = domainDict.encode(number, hostname[i])
    }
  } else {
    if (subdomain) {
      if (pathSegments.length > 0) number = domainDict.encode(number, 'END')
      for (let i = subdomain.length - 1; i >= 0; i--) {
        number = domainDict.encode(number, subdomain[i])
      }
    }
    number = sldDict.encode(number, knownSLD)
  }

  if (knownSLD) {
    number <<= 1n
    if (subdomain) number += 1n
  }
  number <<= 1n
  if (knownSLD) number += 1n

  number <<= 1n
  if (hasIndexPHP) number += 1n
  if (hasIndexHTML || hasIndexPHP) {
    number <<= 1n
    number += 1n
  }
  number <<= 1n
  if (isHTTPS) number += 1n
  number <<= 1n
  if (hasWWW) number += 1n
  number = tldDict.encode(number, knownTLD ? tld : '')
  if (port) {
    number *= 65536n
    number += port
  }
  number <<= 1n
  if (port) number += 1n

  for (let i = 0; i < VERSION; i++) {
    number <<= 1n
    number += 1n
  }
  number <<= 1n

  return numberToString(number, alphabet)
}

// ----------------------------------------------------------- decompress

// ha.mr's decompress(): the full link a payload stands for
export function decompress(input, alphabet = PATH_SAFE) {
  const { tld: tldDict, sld: sldDict, domain: domainDict, path: pathDict } = d()
  let number = stringToNumber(input, alphabet)

  let version = 0
  while (number & 1n) {
    version++
    number >>= 1n
  }
  number >>= 1n
  if (version !== VERSION) throw new LinkError(`unknown version ${version}`)

  const hasPort = number & 1n
  number >>= 1n
  let port
  if (hasPort) {
    port = number % 65536n
    number /= 65536n
  }
  const tldDecodeResult = tldDict.decode(number)
  number = tldDecodeResult.newNumber
  const tld = tldDecodeResult.digit
  const hasWWW = number & 1n
  number >>= 1n
  const isHTTPS = number & 1n
  number >>= 1n
  let indexSuffix = ''
  if (number & 1n) {
    number >>= 1n
    indexSuffix = number & 1n ? '/index.php' : '/index.html'
  }
  number >>= 1n
  const hasKnownSLD = number & 1n
  number >>= 1n
  let hasSubdomain = false
  if (hasKnownSLD) {
    hasSubdomain = number & 1n
    number >>= 1n
  }

  let domain = ''
  let subdomain = ''
  let path = ''

  if (hasKnownSLD) {
    const sldDecodeResult = sldDict.decode(number)
    number = sldDecodeResult.newNumber
    domain = sldDecodeResult.digit
    if (hasSubdomain) {
      while (number > 1n) {
        const r = domainDict.decode(number)
        number = r.newNumber
        if (r.digit === 'END') break
        subdomain += r.digit
      }
    }
  } else {
    const r = domainDict.decode(number)
    number = r.newNumber
    if (r.digit === 'END') {
      const ipv6Number = number & ((1n << 128n) - 1n)
      number >>= 128n
      domain = `[${numberToIPv6(ipv6Number)}]`
    } else {
      domain += r.digit
      while (number > 1n) {
        const r2 = domainDict.decode(number)
        number = r2.newNumber
        if (r2.digit === 'END') break
        domain += r2.digit
      }
    }
  }

  const segmentTypeIndex = number % 3n
  number /= 3n
  let currentSegmentType = ['path', 'query', 'hash'][Number(segmentTypeIndex)]

  let queryParamIndex = 0

  while (number > 1n) {
    if (currentSegmentType === 'path') {
      path += '/'
    } else if (currentSegmentType === 'hash') {
      path += '#'
    } else {
      if (queryParamIndex % 2) path += '='
      else if (queryParamIndex === 0) path += '?'
      else path += '&'
      queryParamIndex++
    }
    const variant = Number(number % BigInt(subalphabets.length + 1))
    number /= BigInt(subalphabets.length + 1)
    if (variant === 0) {
      while (number > 1n) {
        const r = pathDict.decode(number)
        number = r.newNumber
        if (r.digit === '#' && currentSegmentType !== 'hash') break
        path += r.digit
        if (r.digit === '%') {
          const byte = number % 256n
          path += byte.toString(16).padStart(2, '0')
          number /= 256n
        }
      }
    } else {
      const subalphabet = subalphabets[variant - 1]
      const subalphabetLength = BigInt(subalphabet.length + 1)
      while (number > 1n) {
        const index = Number(number % subalphabetLength)
        number /= subalphabetLength
        if (index === 0) break
        path += subalphabet[index - 1]
      }
    }
    if (queryParamIndex % 2) continue
    if (number & 1n) {
      if (currentSegmentType === 'path') {
        number >>= 1n
        currentSegmentType = number & 1n ? 'hash' : 'query'
      } else {
        currentSegmentType = 'hash'
      }
    }
    number >>= 1n
  }

  const pathSplitIndex = path.search(/[?#]/)
  const pathBeforeQuery = pathSplitIndex === -1 ? path : path.slice(0, pathSplitIndex)
  const pathFromQuery = pathSplitIndex === -1 ? '' : path.slice(pathSplitIndex)

  return ''
    + (isHTTPS ? 'https://' : 'http://')
    + (hasWWW ? 'www.' : '')
    + subdomain
    + domain
    + (tld ? '.' + tld : '')
    + (hasPort ? ':' + port : '')
    + pathBeforeQuery
    + indexSuffix
    + pathFromQuery
}
