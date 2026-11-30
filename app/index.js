// The app's API; isère sends it every request that isn't a file in app/. Everything lives
// under /ha.mr, since jeee.you has more than this one showcase:
//   GET /ha.mr/shorten?url=<link>  the short link, https://jeee.you/ha.mr#<payload>, as text;
//                                  POST /ha.mr/shorten takes the link as the body. The payload
//                                  is exactly ha.mr's, so https://ha.mr#<payload> is the same
//                                  link on ha.mr
//   GET /ha.mr/expand?<payload>    the link a percent-encoded payload stands for, as text; 400
//                                  if the payload isn't a short link
//   GET /ha.mr                     301 to /ha.mr/, the page; a browser keeps the #<payload>
//   GET /                          302 to /ha.mr/ (on the LAN: publicly, / is jeee.you's
//                                  directory, served elsewhere)
//
// The page is ha.mr/index.html, which isère serves from flash at /ha.mr/ without running any
// JavaScript on the board: it makes short links, and opens them (a # never reaches a server,
// so the page reads the payload and asks /ha.mr/expand). Nothing is stored: the short link is
// the long one, compressed (see hamr.js). The .bin dictionaries next to this file are also
// served as they are, at /tld.bin and so on.
//
// Public use: /ha.mr/shorten answers any origin (CORS), so a static page elsewhere can call
// it; links and payloads are capped (env.max_link_length, env.max_payload_length), since the
// board spends about 3.7 ms of CPU per character shortening and nothing else runs meanwhile;
// and behind a proxy, short links take the scheme and host it forwards.
import { compress, decompress, LinkError } from './hamr.js'

// where this app lives on the site: short links are <base url><PREFIX>#<payload>
const PREFIX = '/ha.mr'

const CORS = { 'access-control-allow-origin': '*' }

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
  return text(`${baseUrl(request, env)}${PREFIX}#${payload}\n`, 200, CORS)
}

const notAllowed = (allow) => new Response('method not allowed\n', { status: 405, headers: { allow } })
const redirect = (status, location) => new Response(null, { status, headers: { location } })

export default {
  async fetch(request, env) {
    const { path, query } = split(request.url)
    const get = request.method === 'GET' || request.method === 'HEAD'
    // the page is served from flash at /ha.mr/; a short link names /ha.mr, and the browser
    // carries its #<payload> over the redirect
    if (get && path === PREFIX) return redirect(301, `${PREFIX}/`)
    if (get && path === '/') return redirect(302, `${PREFIX}/`)
    if (path === `${PREFIX}/shorten`) {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: { ...CORS, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } })
      }
      if (!get && request.method !== 'POST') return notAllowed('GET, HEAD, POST')
      return shorten(request, env, query)
    }
    if (path === `${PREFIX}/expand`) {
      if (!get) return notAllowed('GET, HEAD')
      if (!query) return text(`give the payload as ${PREFIX}/expand?<percent-encoded payload>\n`, 400, CORS)
      const r = expand(query, env)
      return r.error || text(`${r.target}\n`, 200, { ...CORS, 'cache-control': IMMUTABLE })
    }
    return text(`not found; GET ${PREFIX}/shorten?url=<link> makes a short link\n`, 404)
  },
}
