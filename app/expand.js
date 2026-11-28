// GET /?<payload>: redirects to the link the payload stands for. GET / alone: the front page.
import { decompress, LinkError } from './hamr.js'

export default {
  fetch(request) {
    const url = request.url
    const q = url.indexOf('?')
    const payload = q < 0 ? '' : url.slice(q + 1)
    if (!payload) {
      return new Response(isere.asset('index.html').text(), { headers: { 'content-type': 'text/html; charset=utf-8' } })
    }
    let target
    try {
      target = decompress(decodeURIComponent(payload))
    } catch (e) {
      if (e instanceof LinkError || e instanceof RangeError || e instanceof URIError) {
        return new Response(`not a short link: ${e.message}\n`, { status: 400, headers: { 'content-type': 'text/plain' } })
      }
      throw e
    }
    return new Response(null, { status: 302, headers: { location: target, 'cache-control': 'public, max-age=31536000, immutable' } })
  },
}
