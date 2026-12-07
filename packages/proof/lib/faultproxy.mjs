// Minimal HTTP fault proxy (our own code; stands in for toxiproxy) between the worker and the job server.
// Faults are set per case through a small control API and apply to proxied requests only:
//   latency_ms, jitter_ms        delay before forwarding (both directions combined)
//   drop_pct                     close the client connection without a response (request may or may not reach upstream: see drop_after)
//   drop_after                   "request" = drop before forwarding (upstream never sees it), "response" = forward, then drop the reply
//   hang_ms                      hold the request this long, then forward
//   match                        only fault requests whose path contains this string (e.g. "/cancel")
//   dup_pct                      send the request upstream twice (second copy after dup_gap_ms); the client sees the first reply
//   reorder_pct, reorder_gap_ms  hold this share of requests an extra gap so later requests overtake them
// Control: POST /_faults {...} sets faults; POST /_reset clears them; GET /_stats returns counters.
// Usage: PROXY_PORT=8791 UPSTREAM=http://127.0.0.1:8790 node lab/cases/faultproxy.mjs
import http from "node:http";

const PORT = Number(process.env.PROXY_PORT ?? 8791);
const UP = new URL(process.env.UPSTREAM ?? "http://127.0.0.1:8790");
let F = {}, stats = { proxied: 0, dropped: 0, delayed: 0 };
let s = Number(process.env.SEED ?? 1) >>> 0 || 1;
const rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// pass through the signature headers (contract v3); everything else is reduced to content-type as before
const fwd = (req) => { const h = { "content-type": "application/json" }; for (const k of ["x-ts", "x-nonce", "x-sig"]) if (req.headers[k]) h[k] = req.headers[k]; return h; };
http.createServer(async (req, res) => {
  let body = ""; for await (const c of req) body += c;
  if (req.url === "/_faults" && req.method === "POST") { F = JSON.parse(body || "{}"); if (F.seed) s = F.seed >>> 0 || 1; return res.end("{}"); }
  if (req.url === "/_reset" && req.method === "POST") { F = {}; return res.end("{}"); }
  if (req.url === "/_stats") { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify(stats)); }
  const applies = !F.match || req.url.includes(F.match);
  stats.proxied++;
  if (applies) {
    const d = (F.latency_ms ?? 0) + (F.jitter_ms ? Math.round((rand() * 2 - 1) * F.jitter_ms) : 0) + (F.hang_ms ?? 0);
    if (d > 0) { stats.delayed++; await sleep(d); }
  }
  if (applies && F.reorder_pct && rand() * 100 < F.reorder_pct) { stats.delayed++; await sleep(F.reorder_gap_ms ?? 200); }
  const drop = applies && F.drop_pct && rand() * 100 < F.drop_pct;
  if (drop && (F.drop_after ?? "request") === "request") { stats.dropped++; return req.socket.destroy(); }
  const up = http.request({ host: UP.hostname, port: UP.port, path: req.url, method: req.method, headers: fwd(req) }, (ur) => {
    let out = ""; ur.on("data", (c) => (out += c)); ur.on("end", () => {
      if (drop) { stats.dropped++; return req.socket.destroy(); }
      res.writeHead(ur.statusCode, { "content-type": "application/json" }); res.end(out);
    });
  });
  up.on("error", () => { try { res.writeHead(502); res.end("{}"); } catch {} });
  up.end(body);
  if (applies && F.dup_pct && rand() * 100 < F.dup_pct) { // duplicate delivery: replay upstream, discard its reply
    stats.duplicated = (stats.duplicated ?? 0) + 1;
    setTimeout(() => { const d = http.request({ host: UP.hostname, port: UP.port, path: req.url, method: req.method, headers: fwd(req) }, (r) => r.resume()); d.on("error", () => {}); d.end(body); }, F.dup_gap_ms ?? 5);
  }
}).listen(PORT, "127.0.0.1", () => console.log(`faultproxy on ${PORT} -> ${UP.href}`));
