// GET /shorten?url=<link> or POST /shorten with the link as the body: the short link, as
// text. ?format=json (or Accept: application/json) answers { short, payload, expands }.
// Nothing is stored: the short link is the long one, compressed (see hamr.js).
import { compress, decompress, LinkError } from './hamr.js'

function query(url) {
  const q = url.indexOf('?')
  return new URLSearchParams(q < 0 ? '' : url.slice(q))
}

export default {
  async fetch(request, env) {
    const params = query(request.url)
    const link = request.method === 'POST' ? (await request.text()).trim() : params.get('url')
    if (!link) {
      return new Response('give the link as ?url=<link> or as the POST body\n', { status: 400, headers: { 'content-type': 'text/plain' } })
    }
    let payload
    try {
      payload = compress(link)
    } catch (e) {
      if (e instanceof LinkError) return new Response(`${e.message}\n`, { status: 400, headers: { 'content-type': 'text/plain' } })
      throw e
    }
    const base = env.base_url || `http://${request.headers.get('host') || 'localhost'}`
    const short = `${base.replace(/\/$/, '')}/?${payload}`
    const json = params.get('format') === 'json' || (request.headers.get('accept') || '').indexOf('application/json') >= 0
    if (json) return Response.json({ short, payload, expands: decompress(payload) })
    return new Response(`${short}\n`, { headers: { 'content-type': 'text/plain' } })
  },
}
