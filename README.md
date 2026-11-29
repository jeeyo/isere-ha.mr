# ha.mr on isère

[ha.mr](https://github.com/p2r3/ha.mr)'s link compressor as an [isère](https://github.com/jeeyo/isere) app: a URL shortener with no database, running on a microcontroller. The short link *is* the long one, compressed with ha.mr's Huffman dictionaries of common domains and URL characters, so there is nothing to store and nothing to look up.

```
$ curl 'http://10.0.0.109:8080/shorten?url=https://github.com/p2r3/ha.mr'
http://10.0.0.109:8080/?xG_rgckF1v9BN
$ curl -i 'http://10.0.0.109:8080/?xG_rgckF1v9BN'
HTTP/1.1 302 Found
location: https://github.com/p2r3/ha.mr
```

## Endpoints

| | |
|---|---|
| `GET /?<payload>` | 302 to the link the payload stands for; 400 if it isn't one. |
| `GET /shorten?url=<link>` | The short link as text; `&format=json` (or `Accept: application/json`) gives `{ short, payload, expands }`. |
| `POST /shorten` | The same, with the link as the body. |

Short links use `base_url` (under `env` in `isere.json`) when it is set, otherwise the request's `Host`. All of it is `app/index.js`: isère hands it every request, and it does its own routing. The dictionaries are files in `app/`, so isère also serves them as they are (`GET /tld.bin`).

## What is ported, and what isn't

- **The engine is ha.mr's, bit for bit.** `app/hamr.js` is ha.mr's `compress()` and `decompress()` with the algorithm unchanged. `tests/vectors.json` holds what ha.mr's own code (`third_party/ha.mr/compress.js`, run by Node) makes of 43 links, and CI checks that the port reproduces every one: in Node, and over HTTP on both JS engines.
- **The dictionaries live in flash.** As JS objects, ha.mr's 3,742 dictionary entries need about 600 KB of heap; the FRDM-K64F's JS heap is 96 KB. `tools/gen-dicts.mjs` turns them into binary assets (84 KB of flash) that `app/dict.js` binary-searches a few bytes at a time through `isere.asset()`.
- **A different output alphabet.** ha.mr puts its payload after a `#`, where the browser decodes it and no server ever sees it, so its alphabet includes `#`, `?` and `&`. Here the server decodes, so the payload goes in the query string and uses the 66 characters a URL never escapes (`A-Z a-z 0-9 - . _ ~`). The number underneath is ha.mr's; only its spelling differs, so these links aren't interchangeable with ha.mr's own.
- **Not ported:** the web page (with its QR code generator) and the emoji and QR alphabets. This is an API: shorten and redirect.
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

The long-link cost is BigInt arithmetic: ha.mr holds the whole link as one number and divides it by a small radix per character, so the work grows with the square of the link's length.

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
```

After changing `third_party/ha.mr/compress.js`, run `node tools/gen-dicts.mjs` and `node tools/gen-vectors.mjs` and commit what they write; CI fails if they're stale. `AGENTS.md` has the rest of what developing an isère app takes.

## Licence

This repository is Apache-2.0 (`LICENSE`). ha.mr is MIT (`third_party/ha.mr/LICENSE`, © p2r3); `app/hamr.js` and the generated dictionaries are derived from it and keep that notice.
