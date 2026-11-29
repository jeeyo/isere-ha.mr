// The app's one handler; isère sends it every request. Two things it does:
//   GET /?<payload>              302 to the link the payload stands for; 400 if it isn't one
//   GET /shorten?url=<link>      the short link, as text; POST /shorten takes the link as the
//                                body. ?format=json (or Accept: application/json) answers
//                                { short, payload, expands }.
// Nothing is stored: the short link is the long one, compressed (see hamr.js). The .bin
// dictionaries next to this file are also served as they are, at /tld.bin and so on.
import { compress, decompress, LinkError } from './hamr.js'

const text = (body, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain' } })

// the path and the raw query of request.url (http://<host><path>?<query>)
function split(url) {
  const q = url.indexOf('?')
  const path = (q < 0 ? url : url.slice(0, q)).replace(/^[a-z]+:\/\/[^/]*/, '')
  return { path, query: q < 0 ? '' : url.slice(q + 1) }
}

function expand(payload) {
  let target
  try {
    target = decompress(decodeURIComponent(payload))
  } catch (e) {
    if (e instanceof LinkError || e instanceof RangeError || e instanceof URIError) {
      return text(`not a short link: ${e.message}\n`, 400)
    }
    throw e
  }
  return new Response(null, { status: 302, headers: { location: target, 'cache-control': 'public, max-age=31536000, immutable' } })
}

async function shorten(request, env, query) {
  const params = new URLSearchParams(query)
  const link = request.method === 'POST' ? (await request.text()).trim() : params.get('url')
  if (!link) return text('give the link as ?url=<link> or as the POST body\n', 400)
  let payload
  try {
    payload = compress(link)
  } catch (e) {
    if (e instanceof LinkError) return text(`${e.message}\n`, 400)
    throw e
  }
  const base = env.base_url || `http://${request.headers.get('host') || 'localhost'}`
  const short = `${base.replace(/\/$/, '')}/?${payload}`
  const json = params.get('format') === 'json' || (request.headers.get('accept') || '').indexOf('application/json') >= 0
  if (json) return Response.json({ short, payload, expands: decompress(payload) })
  return text(`${short}\n`)
}

export default {
  async fetch(request, env) {
    const { path, query } = split(request.url)
    const get = request.method === 'GET' || request.method === 'HEAD'
    if (path === '/shorten') {
      if (!get && request.method !== 'POST') {
        return new Response('method not allowed\n', { status: 405, headers: { allow: 'GET, HEAD, POST' } })
      }
      return shorten(request, env, query)
    }
    if (path === '/' && query) {
      if (!get) return new Response('method not allowed\n', { status: 405, headers: { allow: 'GET, HEAD' } })
      return expand(query)
    }
    return text('not found; GET /shorten?url=<link> makes a short link\n', 404)
  },
}
