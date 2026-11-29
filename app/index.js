// The app's one handler; isère sends it every request. What it does:
//   GET /shorten?url=<link>      the short link, https://jeee.you/v1/#<payload>, as text; POST
//                                /shorten takes the link as the body. ?format=json (or Accept:
//                                application/json) answers { short, payload, expands, hamr,
//                                version }, hamr being the same link on ha.mr: the payload is
//                                exactly ha.mr's
//   GET /v1/  (or /v1)           hash.html, for a short link: a # never reaches a server, so
//                                the page sends the payload on as /v1/?<percent-encoded payload>
//   GET /v1/?<payload>           302 to the link the payload stands for; 400 if it isn't one
//   GET /                        302 to the web page (env.home_url)
//
// Versions: the path says how the payload was made, so the algorithm can change without
// breaking links already out. v1 is ha.mr's compressor and its 83-character alphabet. A new
// one gets /v2/ beside it; /v1/ links keep expanding exactly as they do now, for good.
// Nothing is stored: the short link is the long one, compressed (see hamr.js). The .bin
// dictionaries next to this file are also served as they are, at /tld.bin and so on.
//
// Public use: /shorten answers any origin (CORS), so a static page elsewhere can call it;
// links and payloads are capped (env.max_link_length, env.max_payload_length), since the
// board spends about 3.7 ms of CPU per character shortening and nothing else runs meanwhile;
// and behind a proxy, short links take the scheme and host it forwards.
import { compress, decompress, LinkError } from './hamr.js'

const CORS = { 'access-control-allow-origin': '*' }

// the version /shorten makes links in; every version ever published keeps expanding
const VERSION = 1

const text = (body, status = 200, headers = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain', ...headers } })

// the path and the raw query of request.url (http://<host><path>?<query>)
function split(url) {
  const q = url.indexOf('?')
  const path = (q < 0 ? url : url.slice(0, q)).replace(/^[a-z]+:\/\/[^/]*/, '')
  return { path, query: q < 0 ? '' : url.slice(q + 1) }
}

function expand(query, env) {
  let target
  try {
    // ha.mr's alphabet includes # & ? / and more, so the payload arrives percent-encoded
    const payload = decodeURIComponent(query)
    if (payload.length > (env.max_payload_length || 320)) return text('not a short link: too long\n', 414)
    target = decompress(payload)
  } catch (e) {
    if (e instanceof LinkError || e instanceof RangeError || e instanceof URIError) {
      return text(`not a short link: ${e.message}\n`, 400)
    }
    throw e
  }
  return new Response(null, { status: 302, headers: { location: target, 'cache-control': 'public, max-age=31536000, immutable' } })
}

// where short links point: env.base_url, else the scheme and host the request came in on
// (X-Forwarded-Proto and X-Forwarded-Host when a proxy such as Tailscale Funnel is in front)
function baseUrl(request, env) {
  if (env.base_url) return env.base_url.replace(/\/$/, '')
  const h = request.headers
  const proto = (h.get('x-forwarded-proto') || 'http').split(',')[0].trim()
  const host = (h.get('x-forwarded-host') || h.get('host') || 'localhost').split(',')[0].trim()
  return `${proto === 'https' ? 'https' : 'http'}://${host}`
}

async function shorten(request, env, query) {
  const params = new URLSearchParams(query)
  const link = request.method === 'POST' ? (await request.text()).trim() : params.get('url')
  if (!link) return text('give the link as ?url=<link> or as the POST body\n', 400, CORS)
  const max = env.max_link_length || 256
  if (link.length > max) return text(`links are limited to ${max} characters here\n`, 414, CORS)
  let payload
  try {
    payload = compress(link)
  } catch (e) {
    if (e instanceof LinkError) return text(`${e.message}\n`, 400, CORS)
    throw e
  }
  const short = `${baseUrl(request, env)}/v${VERSION}/#${payload}`
  const json = params.get('format') === 'json' || (request.headers.get('accept') || '').indexOf('application/json') >= 0
  if (json) {
    return Response.json({ short, payload, expands: decompress(payload), hamr: `https://ha.mr#${payload}`, version: VERSION }, { headers: CORS })
  }
  return text(`${short}\n`, 200, CORS)
}

export default {
  async fetch(request, env) {
    const { path, query } = split(request.url)
    const get = request.method === 'GET' || request.method === 'HEAD'
    if (path === '/shorten') {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: { ...CORS, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type, accept', 'access-control-max-age': '86400' } })
      }
      if (!get && request.method !== 'POST') {
        return new Response('method not allowed\n', { status: 405, headers: { allow: 'GET, HEAD, POST' } })
      }
      return shorten(request, env, query)
    }
    if (path === '/v1/' || path === '/v1') {
      if (!get) return new Response('method not allowed\n', { status: 405, headers: { allow: 'GET, HEAD' } })
      if (query) return expand(query, env)
      // the hash never reaches a server: hash.html reads it in the browser. Every short link
      // opens through this page, so it is cached briefly: an old copy must not outlive a change.
      return new Response(isere.asset('hash.html').text(), {
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' },
      })
    }
    if (path === '/' && !query && get) {
      return new Response(null, { status: 302, headers: { location: env.home_url || 'https://jeeyo.github.io/jeee.you/' } })
    }
    return text('not found; GET /shorten?url=<link> makes a short link\n', 404)
  },
}
