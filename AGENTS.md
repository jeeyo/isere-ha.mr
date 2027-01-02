# isere-ha.mr

This repository is an [isère](https://github.com/jeeyo/isere) app. **Run `npm install`, then read `node_modules/@jeeyo/isere/AGENTS.md` first**: it is how every isère app works (layout, `isere.json`, handlers, the JavaScript available, memory on a board, assets, building, testing, updating isère). This file covers only this app.

## What it is

A URL shortener with no database, live at https://jeee.you/ha.mr on an FRDM-K64F at home behind a Cloudflare Tunnel (`README.md` has the path). It is [ha.mr](https://github.com/p2r3/ha.mr)'s link compressor ported to isère: the short link *is* the long one, compressed with ha.mr's Huffman dictionaries, so nothing is stored. **A payload must stay exactly ha.mr's**: `jeee.you/ha.mr#<payload>` and `ha.mr#<payload>` open the same link, and CI checks the port against ha.mr's own code.

Everything lives under `/ha.mr`, because [jeee.you](https://jeee.you) is a directory of isère showcases ([`jeeyo/jeee.you`](https://github.com/jeeyo/jeee.you)) and this is one of them. The directory sends links made before the move (`jeee.you/#<payload>`) on to `/ha.mr/`.

| | |
|---|---|
| `GET /ha.mr/` | `app/ha.mr/index.html` from flash: makes short links, and opens `#<payload>` ones by asking `/ha.mr/expand` |
| `GET /ha.mr` | 301 to `/ha.mr/`: what a short link, `https://jeee.you/ha.mr#<payload>`, opens (the browser keeps the `#`) |
| `GET /ha.mr/expand?<payload>` | the link, as text (percent-encoded payload); 400 if it isn't one, 414 if too long; CORS; cacheable forever |
| `GET /ha.mr/shorten?url=<link>`, `POST /ha.mr/shorten` | the short link, as text; 414 past `max_link_length`; CORS |
| `GET /` | 302 to `/ha.mr/` (on the LAN; the public `/` is the directory, not this board) |
| `GET /tld.bin` … | the dictionaries, served as they are (LAN only) |

## Files

```
app/index.js          the API: routing under /ha.mr (PREFIX), redirects, limits, CORS, the base URL (base_url,
                      else X-Forwarded-Proto/Host, else Host)
app/hamr.js           ha.mr's compress()/decompress(), algorithm and bit layout unchanged; parseLink() stands in
                      for a browser's URL parser (isère's URL is minimal)
app/dict.js           binary search over the dictionaries in flash, a few bytes at a time, via isere.asset()
app/*.bin             the dictionaries (84 KB), generated: don't edit by hand
app/ha.mr/index.html  the page, served from flash at /ha.mr/ without JS on the board
third_party/ha.mr/    ha.mr's compress.js (MIT) and its licence: the source of truth for the port
tools/gen-dicts.mjs   app/*.bin from third_party/ha.mr/compress.js (--check: fail if stale)
tools/gen-vectors.mjs tests/vectors.json from ha.mr's own code (--check: fail if stale)
tools/load.mjs        the load test in README.md
tests/engine.test.mjs the port against the vectors, in Node, and the page's script
tests/http.test.mjs   the app over HTTP against ISERE_URL: the page, the redirects, every vector shortened and
                      expanded, limits
isere.json            env: base_url (""), max_link_length (256), max_payload_length (320)
```

## What to keep in mind

- **The dictionaries can't be JS objects.** As objects they need about 600 KB of heap against the board's 96 KB; that is why they are binary assets read in slices. Keep it that way.
- **CPU per character.** Shortening costs about 3.7 ms of board CPU per character (BigInt arithmetic), and nothing else runs meanwhile; the length limits in `isere.json` protect the board, with Cloudflare's rate limit on `/ha.mr/shorten` in front.
- **After changing `third_party/ha.mr/compress.js`**, run `node tools/gen-dicts.mjs` and `node tools/gen-vectors.mjs` and commit what they write: CI fails on stale output.
- The deployment's Cloudflare Tunnel config is in `jeeyo/home` (`k8s/manifests/jeee.you/`), not here; it routes only `/ha.mr`, `/ha.mr/`, `/ha.mr/expand` and `/ha.mr/shorten` to the board (at `10.0.20.9:8080`, on a VLAN of its own), and the rest of jeee.you to the directory.

## Checking a change

```sh
npm install                                                          # isère
node --test tests/engine.test.mjs                                    # the port, in Node
cmake -B build -DISERE_JS_ENGINE=jerryscript && cmake --build build -j    # Linux (in Docker on a Mac)
./build/isere_hamr &
ISERE_URL=http://127.0.0.1:8080 node --test tests/http.test.mjs
```

Then both engines, then the board (`node_modules/@jeeyo/isere/portable/frdm-k64f/AGENTS.md` has building and flashing); the same HTTP tests run against `ISERE_URL=http://<board ip>:8080`.
