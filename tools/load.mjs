#!/usr/bin/env node
// Load test: closed-loop clients hammering one request each, at several concurrency levels.
//
//   node tools/load.mjs [--url http://10.0.0.109:8080] [--seconds 15] [--conns "1 2 4 8"] [--md]
//
// Workloads: expanding a short link (what the page at / asks), shortening a typical link, and shortening a
// 158-character one, the longest in tests/vectors.json. Each client waits for its answer
// before sending the next request (keep-alive, like a browser or Cloudflare's tunnel), so
// throughput is what the board sustains, and the latency includes the queue behind other
// clients. Anything but the expected status (503 when the board's 4 connection slots are
// full, 504 at the 5 s handler deadline) is counted as an error.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const BASE = new URL(opt('url', process.env.ISERE_URL || 'http://10.0.0.109:8080'));
const SECONDS = Number(opt('seconds', 15));
const CONNS = opt('conns', '1 2 4 8').split(/\s+/).map(Number);
const MD = args.includes('--md');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const vectors = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/vectors.json'), 'utf8'));
const typical = vectors.find((v) => v.link === 'https://github.com/p2r3/ha.mr') || vectors[0];
const longest = vectors.reduce((a, b) => (b.link.length > a.link.length ? b : a));

const workloads = [
  { name: `expand (${typical.payload.length}-char payload)`, path: `/ha.mr/expand?${encodeURIComponent(typical.payload)}`, status: 200 },
  { name: `shorten (${typical.link.length}-char link)`, path: `/ha.mr/shorten?url=${encodeURIComponent(typical.link)}`, status: 200 },
  { name: `shorten (${longest.link.length}-char link)`, path: `/ha.mr/shorten?url=${encodeURIComponent(longest.link)}`, status: 200 },
];

const lib = BASE.protocol === 'https:' ? https : http;

function once(agent, p) {
  return new Promise((resolve) => {
    const start = process.hrtime.bigint();
    const req = lib.get({ host: BASE.hostname, port: BASE.port, path: p, agent, timeout: 15000 }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, ms: Number(process.hrtime.bigint() - start) / 1e6 }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve({ status: 0, ms: Number(process.hrtime.bigint() - start) / 1e6 }));
  });
}

const pct = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : NaN);

async function run(w, conns) {
  const agent = new lib.Agent({ keepAlive: true, maxSockets: conns });
  const end = Date.now() + SECONDS * 1000;
  const lat = [];
  const bad = {};
  await Promise.all(Array.from({ length: conns }, async () => {
    while (Date.now() < end) {
      const r = await once(agent, w.path);
      if (r.status === w.status) lat.push(r.ms);
      else bad[r.status || 'net'] = (bad[r.status || 'net'] || 0) + 1;
    }
  }));
  agent.destroy();
  lat.sort((a, b) => a - b);
  return { ok: lat.length, rps: lat.length / SECONDS, p50: pct(lat, 0.5), p99: pct(lat, 0.99), bad };
}

const version = await fetch(new URL('/__version', BASE)).then((r) => r.json()).catch(() => ({}));
console.error(`[load] ${BASE.origin} ${JSON.stringify(version)} ${SECONDS}s per cell`);

const rows = [];
for (const w of workloads) {
  for (const c of CONNS) {
    const r = await run(w, c);
    const errs = Object.entries(r.bad).map(([s, n]) => `${n}× ${s}`).join(', ') || '0';
    rows.push([w.name, c, r.rps.toFixed(1), `${r.p50.toFixed(0)} ms`, `${r.p99.toFixed(0)} ms`, errs]);
    console.error(`[load] ${w.name} ×${c}: ${r.rps.toFixed(1)} req/s p50 ${r.p50.toFixed(0)} ms p99 ${r.p99.toFixed(0)} ms errors ${errs}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

if (MD) {
  console.log('| workload | clients | req/s | p50 | p99 | errors |');
  console.log('|---|---:|---:|---:|---:|---|');
  for (const r of rows) console.log(`| ${r.join(' | ')} |`);
}
