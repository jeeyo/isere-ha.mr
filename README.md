# jeee.you

A URL shortener with no database, running on a microcontroller: [ha.mr](https://github.com/p2r3/ha.mr)'s link compressor as an [isère](https://github.com/jeeyo/isere) app on an NXP FRDM-K64F. The short link *is* the long one, compressed with ha.mr's Huffman dictionaries of common domains and URL characters, so there is nothing to store and nothing to look up.

```
$ curl 'https://jeee.you/shorten?url=https://github.com/p2r3/ha.mr'
https://jeee.you/v1/#OhvUjZg4]p;g
```

**A jeee.you link is a ha.mr link on another domain.** The part after the `#` is exactly what [ha.mr](https://ha.mr) makes of the link, in ha.mr's own 83-character alphabet, so `jeee.you/v1/#OhvUjZg4]p;g` and `ha.mr#OhvUjZg4]p;g` open the same page. `tests/engine.test.mjs` checks the board against ha.mr's own `compress()` and `decompress()` for every link in `tests/vectors.json`. The difference is who decodes: ha.mr's page decodes in your browser and asks before it redirects; here the browser hands the payload to the board, which decodes it and redirects straight away.

The web page is `site/`, on GitHub Pages: a form that calls the API and shows both links.

## How it's served

```
browser ── GitHub Pages (site/index.html)
   │
   └── https://jeee.you ── Cloudflare (TLS, cache, rate limits) ── Cloudflare Tunnel
                                                                       │
                       home cluster: cloudflared ── LAN ── FRDM-K64F at 10.0.0.109:8080
```

- **Cloudflare Tunnel.** `cloudflared` runs in the home cluster (its config is in `jeeyo/home`, `k8s/manifests/jeee-you-resources/`) and connects out to Cloudflare, so no port is open at home. It routes only `/`, `/v<n>/`, `/v<n>/expand`, `/shorten` and `/__version` to the board; `/__metrics` and the dictionary files stay on the LAN.
- **Links are versioned.** `/v1/` says the payload is ha.mr's compressor in its 83-character alphabet. If the algorithm ever changes, new links get `/v2/` and `/v1/` links keep expanding exactly as before: a version, once published, is forever. `jeee.you` alone redirects to the web page.
- **Opening a link shows where it goes first.** A `#` never reaches a server, so `/v1/` is a small page (`app/go.html`) whose script asks the board `/v1/expand?<percent-encoded payload>` (ha.mr's alphabet includes `#`, `&`, `?` and `/`), shows the link it gets back, and goes there when you click Proceed, as ha.mr does. The page is cached for 5 minutes; every link opens through it, so an old copy must not outlive a change.
- **Cloudflare caches expands.** A payload always expands to the same place, and the board says so (`cache-control: public, max-age=31536000, immutable`), so with a cache rule Cloudflare answers repeat visits itself and the board only sees the first.
- **Cloudflare rate-limits `/shorten`.** The board sustains about 11 shortens a second (see the load test below), and a long link holds it for a third of a second with nothing else running, so a rate-limiting rule keeps one client from starving the rest.
- **The board protects itself too:** links longer than 256 characters and payloads longer than 320 are refused with 414 (`max_link_length`, `max_payload_length` in `isere.json`), since the CPU a link costs grows with its length (about 1 s at 256 characters).

## Endpoints

| | |
|---|---|
| `GET /v1/#<payload>` | A short link (`/v1#<payload>` works too): `/v1/` serves `app/go.html`, which asks `/v1/expand` where the link goes, shows it, and goes there on Proceed. Needs JavaScript. |
| `GET /v1/expand?<payload>` | The link the payload stands for, as text, percent-encoded; 400 if it isn't one, 414 if it's too long. Any origin may call it (CORS). |
| `GET /v1/?<payload>` | 302 to the link the payload stands for, percent-encoded; 400 if it isn't one, 414 if it's too long. Without JavaScript (`curl`), use this directly: `curl -i "https://jeee.you/v1/?$(node -p 'encodeURIComponent(process.argv[1])' 'OhvUjZg4]p;g')"`. |
| `GET /` | 302 to the web page (`home_url` in `isere.json`). |
| `GET /shorten?url=<link>` | The short link as text. Its payload, after the `#`, is ha.mr's, so `https://ha.mr#<payload>` is the same link on ha.mr. 414 for links over 256 characters. Any origin may call it (CORS). |
| `POST /shorten` | The same, with the link as the body. |

Short links use `base_url` (under `env` in `isere.json`) when it is set, otherwise the scheme and host the request came in on (`X-Forwarded-Proto` and `X-Forwarded-Host` behind a proxy, else `Host`). All of it is `app/index.js`: isère hands it every request, and it does its own routing. The dictionaries are files in `app/`, so isère also serves them as they are (`GET /tld.bin`).

## What is ported, and what isn't

- **The engine is ha.mr's, bit for bit.** `app/hamr.js` is ha.mr's `compress()` and `decompress()` with the algorithm unchanged. `tests/vectors.json` holds what ha.mr's own code (`third_party/ha.mr/compress.js`, run by Node) makes of 42 links, and CI checks that the port reproduces every one: in Node, and over HTTP on both JS engines.
- **The dictionaries live in flash.** As JS objects, ha.mr's 3,742 dictionary entries need about 600 KB of heap; the FRDM-K64F's JS heap is 96 KB. `tools/gen-dicts.mjs` turns them into binary assets (84 KB of flash) that `app/dict.js` binary-searches a few bytes at a time through `isere.asset()`.
- **ha.mr's alphabet, after a `#`.** ha.mr puts its payload after a `#`, where the browser decodes it and no server ever sees it, so its 83-character alphabet includes `#`, `?` and `&`. jeee.you uses the same alphabet and the same place, so its payloads are ha.mr's; the board only needs them percent-encoded in a query, which `app/go.html` does. Some apps cut links short at characters like `]` or `)`, which that alphabet includes.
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

`node tools/load.mjs --url http://10.0.0.109:8080 --md`, run from a node of the home cluster (wired, as `cloudflared` is), 15 s per cell, 29 November 2026, jeee.you 0.4.0 on isère 28d1007 (0.5.0 only moved the links under `/v1/`), JerryScript. Each client sends its next request as soon as the last is answered, over keep-alive. An expand is the `/v1/?<payload>` request the board answers (measured before `/v1/expand`, which does the same work and answers with text); the page at `/v1/` in front of it is cached.

| workload | clients | req/s | p50 | p99 | errors |
|---|---:|---:|---:|---:|---|
| expand (12-char payload) | 1 | 26.0 | 38 ms | 51 ms | 0 |
| expand (12-char payload) | 2 | 27.9 | 72 ms | 78 ms | 0 |
| expand (12-char payload) | 4 | 28.0 | 108 ms | 217 ms | 0 |
| expand (12-char payload) | 8 | 25.2 | 164 ms | 750 ms | 6× 503, 6885× refused |
| shorten (29-char link) | 1 | 10.8 | 92 ms | 97 ms | 0 |
| shorten (29-char link) | 2 | 11.1 | 182 ms | 186 ms | 0 |
| shorten (29-char link) | 4 | 11.2 | 273 ms | 548 ms | 0 |
| shorten (29-char link) | 8 | 10.0 | 417 ms | 1761 ms | 4× 503, 7546× refused |
| shorten (158-char link) | 1 | 3.2 | 311 ms | 406 ms | 0 |
| shorten (158-char link) | 2 | 3.3 | 619 ms | 658 ms | 0 |
| shorten (158-char link) | 4 | 3.5 | 930 ms | 1860 ms | 0 |
| shorten (158-char link) | 8 | 3.2 | 1407 ms | 6426 ms | 3× 503, 7452× refused |
pod "hamr-load" deleted from default namespace

- **The board saturates at one client.** It has one CPU and one JS engine, so a second client only adds queueing: about 28 expands, 11 typical shortens or 3.3 long shortens a second, however many ask.
- **Four connections, then refusals.** isère keeps 4 connection slots; at 8 clients the others are refused at connect (or answered 503 when no slot can be freed), and every client that gets in is still served.
- **It holds up.** After all twelve cells (about 3 minutes flat out) the JS engine had never been replaced, the JS heap was at 45 KB of 96 KB, and the lowest free C heap was 76 KB of the 189 KB.
- **Measure from a wired host.** The same run from a laptop on Wi-Fi swung between a third and the full throughput from one run to the next, with p99s in seconds: the board's own time per request (`Server-Timing`) stayed at 94 ms for a typical shorten throughout.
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
