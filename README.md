# jeee.you

A URL shortener with no database, running on a microcontroller: [ha.mr](https://github.com/p2r3/ha.mr)'s link compressor as an [isère](https://github.com/jeeyo/isere) app on an NXP FRDM-K64F. The short link *is* the long one, compressed with ha.mr's Huffman dictionaries of common domains and URL characters, so there is nothing to store and nothing to look up.

```
$ curl 'https://jeee.you/shorten?url=https://github.com/p2r3/ha.mr'
https://jeee.you/?xG_rgckF1v9BN
$ curl -i 'https://jeee.you/?xG_rgckF1v9BN'
HTTP/2 302
location: https://github.com/p2r3/ha.mr
```

The web page is `site/`, on GitHub Pages; it calls the API from the browser, and shows each short link on [ha.mr](https://ha.mr) as well: the same number in ha.mr's alphabet (`site/hamr-link.js`), which ha.mr itself expands to the same link. `tests/engine.test.mjs` checks that against ha.mr's own `compress()` and `decompress()` for every link in `tests/vectors.json`.

## How it's served

```
browser ── GitHub Pages (site/index.html)
   │
   └── https://jeee.you ── Cloudflare (TLS, cache, rate limits) ── Cloudflare Tunnel
                                                                       │
                       home cluster: cloudflared ── LAN ── FRDM-K64F at 10.0.0.109:8080
```

- **Cloudflare Tunnel.** `cloudflared` runs in the home cluster (its config is in `jeeyo/home`, `k8s/manifests/hamr-resources/`) and connects out to Cloudflare, so no port is open at home. It routes only `/`, `/shorten` and `/__version` to the board; `/__metrics` and the dictionary files stay on the LAN.
- **Cloudflare caches expands.** A short link always expands to the same place, and the board says so (`cache-control: public, max-age=31536000, immutable`), so with a cache rule Cloudflare answers repeat visits itself and the board only sees the first.
- **Cloudflare rate-limits `/shorten`.** The board sustains about 11 shortens a second (see the load test below), and a long link holds it for a third of a second with nothing else running, so a rate-limiting rule keeps one client from starving the rest.
- **The board protects itself too:** links longer than 256 characters and payloads longer than 320 are refused with 414 (`max_link_length`, `max_payload_length` in `isere.json`), since the CPU a link costs grows with its length (about 1 s at 256 characters).

## Endpoints

| | |
|---|---|
| `GET /?<payload>` | 302 to the link the payload stands for; 400 if it isn't one, 414 if it's too long. |
| `GET /#<payload>` | The same link in ha.mr's 83-character spelling: `/` serves a small page (`app/hash.html`) whose script respells the payload and goes to `/?<payload>`. |
| `GET /shorten?url=<link>` | The short link as text; `&format=json` (or `Accept: application/json`) gives `{ short, payload, expands, hash_short, hamr }`. 414 for links over 256 characters. Any origin may call it (CORS). |
| `POST /shorten` | The same, with the link as the body. |

Short links use `base_url` (under `env` in `isere.json`) when it is set, otherwise the scheme and host the request came in on (`X-Forwarded-Proto` and `X-Forwarded-Host` behind a proxy, else `Host`). All of it is `app/index.js`: isère hands it every request, and it does its own routing. The dictionaries are files in `app/`, so isère also serves them as they are (`GET /tld.bin`).

## What is ported, and what isn't

- **The engine is ha.mr's, bit for bit.** `app/hamr.js` is ha.mr's `compress()` and `decompress()` with the algorithm unchanged. `tests/vectors.json` holds what ha.mr's own code (`third_party/ha.mr/compress.js`, run by Node) makes of 43 links, and CI checks that the port reproduces every one: in Node, and over HTTP on both JS engines.
- **The dictionaries live in flash.** As JS objects, ha.mr's 3,742 dictionary entries need about 600 KB of heap; the FRDM-K64F's JS heap is 96 KB. `tools/gen-dicts.mjs` turns them into binary assets (84 KB of flash) that `app/dict.js` binary-searches a few bytes at a time through `isere.asset()`.
- **Two spellings of the same number.** ha.mr puts its payload after a `#`, where the browser decodes it and no server ever sees it, so its 83-character alphabet includes `#`, `?` and `&`. Here the board decodes, so the default short link carries the payload in the query string, in the 66 characters a URL never escapes (`A-Z a-z 0-9 - . _ ~`): `jeee.you/?xG_rgckF1v9BN`. It works anywhere, `curl` included, with one 302. The same number in ha.mr's spelling works too, after a `#`: `jeee.you/#OhvUjZg4]p;g`, about 5% shorter and with exactly ha.mr's payload (`ha.mr#OhvUjZg4]p;g` is the same link). That form needs JavaScript: the board serves a small page at `/` that respells the hash and goes to the `/?` link. Some apps also cut links at characters like `]` or `)`, which ha.mr's alphabet includes.
- **Not ported:** ha.mr's QR code generator and its emoji and QR alphabets. The web page (`site/`) is new and much smaller: a form that calls the API.
- **Links are parsed strictly.** isère's `URL` is minimal, so `parseLink()` does what ha.mr gets from a browser's URL parser for http(s) links (lower-cased host, default ports dropped, `.` and `..` segments resolved). It refuses other protocols, credentials, and non-ASCII host names (a browser would punycode those; isère can't).

## On the FRDM-K64F

Measured on the board (JerryScript, 120 MHz Cortex-M4F):

| | |
|---|---|
| Flash | 738 KB of 1 MB (isère, the app, 84 KB of dictionaries) |
| JS heap in use | 44 KB of 96 KB, of which the engine's module is 15 KB |
| C heap free, lowest | 104 KB |
| Shorten / expand a short link (≤ 30 characters) | 50–80 ms / 30–40 ms of CPU |
| Shorten / expand a 158-character link | 320 ms / 280 ms of CPU |
| Shorten a link that compresses badly, by length | 64: 0.23 s, 128: 0.45 s, 256: 0.94 s, 512: 1.9 s |

The long-link cost is BigInt arithmetic: ha.mr holds the whole link as one number and divides it by a small radix per character. Nothing else runs on the board while a request computes, hence the 256-character limit.

### Load test

`node tools/load.mjs --url http://10.0.0.109:8080 --md`, over the LAN, 15 s per cell, 29 November 2026, isère 28d1007, JerryScript. Each client sends its next request as soon as the last is answered, over keep-alive.

| workload | clients | req/s | p50 | p99 | errors |
|---|---:|---:|---:|---:|---|
| expand (13-char payload) | 1 | 23.3 | 41 ms | 65 ms | 0 |
| expand (13-char payload) | 2 | 28.0 | 71 ms | 88 ms | 0 |
| expand (13-char payload) | 4 | 28.2 | 108 ms | 217 ms | 0 |
| expand (13-char payload) | 8 | 27.8 | 147 ms | 622 ms | 1292 refused |
| shorten (29-char link) | 1 | 10.4 | 95 ms | 117 ms | 0 |
| shorten (29-char link) | 2 | 11.4 | 176 ms | 203 ms | 0 |
| shorten (29-char link) | 4 | 11.5 | 267 ms | 535 ms | 0 |
| shorten (29-char link) | 8 | 11.5 | 363 ms | 1543 ms | 1331 refused |
| shorten (158-char link) | 1 | 3.1 | 311 ms | 410 ms | 0 |
| shorten (158-char link) | 2 | 3.4 | 607 ms | 705 ms | 0 |
| shorten (158-char link) | 4 | 3.5 | 911 ms | 1868 ms | 0 |
| shorten (158-char link) | 8 | 3.7 | 1243 ms | 5281 ms | 1292 refused |

- **The board saturates at one client.** It has one CPU and one JS engine, so a second client only adds queueing: about 28 expands, 11 typical shortens or 3.5 long shortens a second, however many ask.
- **Four connections, then refusals.** isère keeps 4 connection slots; at 8 clients the other 4 are refused at connect, and every client that gets in is still served.
- **It holds up.** After all twelve cells (about 3 minutes flat out) the JS engine had never been replaced, the JS heap was at 44 KB of 96 KB, and the lowest free C heap was 76 KB of the 189 KB.
- **Through Cloudflare** expands of popular links never reach the board, and `/shorten` is rate-limited before it does, so these figures are the board's ceiling, not the site's.

## Build, run, test

```sh
git submodule update --init isere
git -C isere submodule update --init 3rdparty/FreeRTOS 3rdparty/quickjs 3rdparty/jerryscript 3rdparty/mbedtls 3rdparty/lwip

node --test tests/engine.test.mjs                    # the engine alone, in Node

cmake -B build -DJS_RUNTIME=jerryscript && cmake --build build -j    # Linux (in Docker on a Mac)
./build/isere_hamr &
ISERE_URL=http://127.0.0.1:8080 node --test tests/http.test.mjs

cmake -B build-k64f -DISERE_BOARD=frdm-k64f -DJS_RUNTIME=jerryscript && cmake --build build-k64f -j
openocd -f interface/cmsis-dap.cfg -c "transport select swd" -f target/kx.cfg \
  -c init -c "kinetis mdm halt" -c "program build-k64f/isere_hamr.elf verify" -c "reset run" -c shutdown
ISERE_URL=http://<board ip>:8080 node --test tests/http.test.mjs
node tools/load.mjs --url http://<board ip>:8080        # the load test above
```

The page: open `site/index.html` with `?api=http://<board ip>:8080` to try it against a board on the LAN. Pushing `site/` to `main` deploys it to GitHub Pages (`.github/workflows/pages.yml`).

After changing `third_party/ha.mr/compress.js`, run `node tools/gen-dicts.mjs` and `node tools/gen-vectors.mjs` and commit what they write; CI fails if they're stale. `AGENTS.md` has the rest of what developing an isère app takes.

## Licence

This repository is Apache-2.0 (`LICENSE`). ha.mr is MIT (`third_party/ha.mr/LICENSE`, © p2r3); `app/hamr.js` and the generated dictionaries are derived from it and keep that notice.
