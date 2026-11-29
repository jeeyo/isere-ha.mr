// The app's one handler; isère sends it every request. What it does:
//   GET /shorten?url=<link>      the short link, https://jeee.you/v1/#<payload>, as text; POST
//                                /shorten takes the link as the body. The payload is exactly
//                                ha.mr's, so https://ha.mr#<payload> is the same link on ha.mr
//   GET /v1/  (or /v1)           go.html, for a short link: a # never reaches a server, so the
//                                page asks /v1/expand where the link goes, shows it, and goes
//                                there when asked, as ha.mr does
//   GET /v1/expand?<payload>     the link a percent-encoded payload stands for, as text
//   GET /v1/?<payload>           302 to that link (for clients without JavaScript); either
//                                answers 400 if the payload isn't a short link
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

// a payload always expands to the same link, so its answers can be cached for good
const IMMUTABLE = 'public, max-age=31536000, immutable'

// { target } for a percent-encoded payload, or { error: <Response> }
function expand(query, env) {
  try {
    // ha.mr's alphabet includes # & ? / and more, so the payload arrives percent-encoded
    const payload = decodeURIComponent(query)
    if (payload.length > (env.max_payload_length || 320)) return { error: text('not a short link: too long\n', 414, CORS) }
    return { target: decompress(payload) }
  } catch (e) {
    if (e instanceof LinkError || e instanceof RangeError || e instanceof URIError) {
      return { error: text(`not a short link: ${e.message}\n`, 400, CORS) }
    }
    throw e
  }
}

// where short links point: env.base_url, else the scheme and host the request came in on
// (X-Forwarded-Proto and X-Forwarded-Host when a proxy such as Cloudflare's tunnel is in front)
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
  return text(`${baseUrl(request, env)}/v${VERSION}/#${payload}\n`, 200, CORS)
}

export default {
  async fetch(request, env) {
    const { path, query } = split(request.url)
    const get = request.method === 'GET' || request.method === 'HEAD'
    if (path === '/shorten') {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: { ...CORS, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } })
      }
      if (!get && request.method !== 'POST') {
        return new Response('method not allowed\n', { status: 405, headers: { allow: 'GET, HEAD, POST' } })
      }
      return shorten(request, env, query)
    }
    if (path === '/v1/expand') {
      if (!get) return new Response('method not allowed\n', { status: 405, headers: { allow: 'GET, HEAD' } })
      if (!query) return text('give the payload as /v1/expand?<percent-encoded payload>\n', 400, CORS)
      const r = expand(query, env)
      return r.error || text(`${r.target}\n`, 200, { ...CORS, 'cache-control': IMMUTABLE })
    }
    if (path === '/v1/' || path === '/v1') {
      if (!get) return new Response('method not allowed\n', { status: 405, headers: { allow: 'GET, HEAD' } })
      if (query) {
        const r = expand(query, env)
        return r.error || new Response(null, { status: 302, headers: { location: r.target, 'cache-control': IMMUTABLE } })
      }
      // the hash never reaches a server: go.html reads it in the browser. Every short link
      // opens through this page, so it is cached briefly: an old copy must not outlive a change.
      return new Response(isere.asset('go.html').text(), {
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' },
      })
    }
    if (path === '/' && !query && get) {
      return new Response(null, { status: 302, headers: { location: env.home_url || 'https://jeeyo.github.io/jeee.you/' } })
    }
    return text('not found; GET /shorten?url=<link> makes a short link\n', 404)
  },
}
