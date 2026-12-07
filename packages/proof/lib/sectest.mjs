// Security checks for contract v3 and the deploy guards. Each check states the expected answer.
// Needs: a job server with JOB_SECRET (JOB_URL, JOB_SECRET), and a worker started WITHOUT TEST_HOOKS and WITH
// STOP_TOKEN (PW_URL, STOP_TOKEN). Writes one JSON line per check to OUT.
import crypto from "node:crypto";
import fs from "node:fs";
const J = process.env.JOB_URL, B = process.env.PW_URL, SEC = process.env.JOB_SECRET, TOK = process.env.STOP_TOKEN, OUT = process.env.OUT;
const sign = (path, ts, nonce, body, key = SEC) => crypto.createHmac("sha256", key).update(`POST\n${path}\n${ts}\n${nonce}\n${body}`).digest("hex");
async function call(path, { ts = Date.now(), nonce = crypto.randomUUID(), sig, body = "{}", headers = {} } = {}) {
  const h = { "x-ts": String(ts), "x-nonce": nonce, ...headers };
  if (sig !== null) h["x-sig"] = sig ?? sign(path, ts, nonce, body);
  const r = await fetch(`${J}${path}`, { method: "POST", body, headers: h }); return r.status;
}
const results = [];
const check = (name, got, want) => { const ok = got === want; results.push({ name, got, want, ok }); console.log(ok ? "ok  " : "FAIL", name, got, want); };
const p = "/cycles/sec-1/cancel";
check("no signature is refused", await call(p, { sig: null }), 401);
check("wrong key is refused", await call(p, { sig: sign(p, Date.now(), "n1", "{}", "not-the-key"), nonce: "n1" }), 401);
check("signature for another cycle is refused", await (async () => { const ts = Date.now(), n = crypto.randomUUID(); return call(p, { ts, nonce: n, sig: sign("/cycles/sec-2/cancel", ts, n, "{}") }); })(), 401);
check("tampered body is refused", await (async () => { const ts = Date.now(), n = crypto.randomUUID(); return call(p, { ts, nonce: n, sig: sign(p, ts, n, "{}"), body: '{"x":1}' }); })(), 401);
check("timestamp 60 s old is refused", await call(p, { ts: Date.now() - 60_000 }), 401);
const ts = Date.now(), n = crypto.randomUUID(), s = sign(p, ts, n, "{}");
check("valid signed call is accepted", await call(p, { ts, nonce: n, sig: s }), 200);
check("the same call replayed is refused", await call(p, { ts, nonce: n, sig: s }), 401);
// worker guards (deploy configuration: no TEST_HOOKS, STOP_TOKEN set)
check("test hook /admin/reset is not reachable", (await fetch(`${B}/admin/reset`, { method: "POST" })).status, 404);
check("test hook /admin/gate is not reachable", (await fetch(`${B}/admin/gate?cycle=x&point=y`)).status, 404);
check("stop without token is refused", (await fetch(`${B}/cycles/sec-1/stop`, { method: "POST", body: '{"arm":"contract3"}' })).status, 401);
check("stop with wrong token is refused", (await fetch(`${B}/cycles/sec-1/stop`, { method: "POST", body: '{"arm":"contract3"}', headers: { authorization: "Bearer wrong" } })).status, 401);
fs.writeFileSync(OUT, results.map((r) => JSON.stringify(r)).join("\n") + "\n");
console.log(`${results.filter((r) => r.ok).length}/${results.length} checks as expected`);
