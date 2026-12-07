// External job server (solver stand-in), outside workerd.
// Keeps its own ledger: this is the independent truth for "is a job still running".
import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";

const PORT = Number(process.env.JOB_PORT ?? 8790);
const LEDGER = process.env.JOB_LEDGER ?? "reports/job-ledger.jsonl";
const HARD_DEADLINE_MS = 120_000; // no job outlives this, whatever happens
const jobs = new Map(); // job_id -> job
const byKey = new Map(); // idem_key -> job_id
const fenced = new Set(); // cycles that were stopped: new jobs for them are refused (fence token on submit)
let seq = 0;
const SECRET = process.env.JOB_SECRET ?? "";
const seenNonces = new Map(); // nonce -> expiry (replay protection)
function verify(req, path, body) {
  if (!SECRET) return null;
  const ts = Number(req.headers["x-ts"]), nonce = String(req.headers["x-nonce"] ?? ""), sig = String(req.headers["x-sig"] ?? "");
  if (!ts || !nonce || !sig) return "missing signature";
  if (Math.abs(Date.now() - ts) > 30_000) return "stale timestamp";
  for (const [n, exp] of seenNonces) if (exp < Date.now()) seenNonces.delete(n);
  if (seenNonces.has(nonce)) return "replayed nonce";
  const want = crypto.createHmac("sha256", SECRET).update(`${req.method}\n${path}\n${ts}\n${nonce}\n${body}`).digest("hex");
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return "bad signature";
  seenNonces.set(nonce, Date.now() + 60_000);
  return null;
}

const append = (e) => fs.appendFileSync(LEDGER, JSON.stringify({ ts: Date.now(), ...e }) + "\n");
const finish = (job, state) => {
  if (job.state !== "running") return;
  job.state = state; job.ended_at = Date.now(); clearTimeout(job.timer);
  append({ event: state, job_id: job.job_id, op_id: job.op_id });
};

const server = http.createServer(async (req, res) => {
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  let body = "";
  for await (const c of req) body += c;
  const data = body ? JSON.parse(body) : {};
  const url = new URL(req.url, "http://x");

  // contract v3: one signed call fences the cycle and cancels all of its running jobs, atomically (single-threaded
  // server, no await between fence and cancel). Requires an HMAC signature when JOB_SECRET is set:
  // x-sig = hex(HMAC-SHA256(secret, `${method}\n${path}\n${x-ts}\n${x-nonce}\n${body}`)), ts within 30 s, nonce single-use.
  let mc = url.pathname.match(/^\/cycles\/([^/]+)\/cancel$/);
  if (req.method === "POST" && mc) {
    const why = verify(req, url.pathname, body);
    if (why) { append({ event: "rejected_sig", reason: why, path: url.pathname }); return send(401, { error: why }); }
    const cycle = decodeURIComponent(mc[1]);
    fenced.add(cycle);
    const cancelled = [];
    for (const j of jobs.values()) if (j.cycle_id === cycle && j.state === "running") { finish(j, "cancelled"); cancelled.push(j.job_id); }
    append({ event: "cycle_cancel", cycle_id: cycle, cancelled });
    return send(200, { ok: true, fenced: true, cancelled, running: [] });
  }
  if (req.method === "POST" && url.pathname === "/fence") { fenced.add(data.cycle); append({ event: "fence", cycle_id: data.cycle }); return send(200, { ok: true }); }
  if (req.method === "POST" && url.pathname === "/jobs") {
    if (data.cycle_id && fenced.has(data.cycle_id) && req.headers["x-control"] !== "plant") { /* "plant" = harness-only positive control; the fault proxy never forwards this header */ append({ event: "refused_fenced", cycle_id: data.cycle_id, op_id: data.op_id }); return send(409, { error: "cycle fenced" }); }
    if (data.idem_key && byKey.has(data.idem_key)) {
      const j = jobs.get(byKey.get(data.idem_key));
      append({ event: "dedup", job_id: j.job_id, idem_key: data.idem_key });
      return send(200, { job_id: j.job_id, deduplicated: true });
    }
    const job = { job_id: `job-${++seq}`, ...data, state: "running", started_at: Date.now() };
    const dur = Math.min(data.duration_ms ?? 1500, HARD_DEADLINE_MS);
    job.timer = setTimeout(() => { job.result = 42; finish(job, "done"); }, dur);
    jobs.set(job.job_id, job);
    if (data.idem_key) byKey.set(data.idem_key, job.job_id);
    append({ event: "accepted", job_id: job.job_id, op_id: data.op_id, cycle_id: data.cycle_id, idem_key: data.idem_key });
    return send(200, { job_id: job.job_id });
  }
  let m = url.pathname.match(/^\/jobs\/([^/]+)(\/cancel)?$/);
  if (m) {
    const job = jobs.get(m[1]);
    if (!job) return send(404, { state: "unknown" });
    if (m[2] && req.method === "POST") finish(job, "cancelled");
    const { timer, ...pub } = job;
    return send(200, pub);
  }
  if (url.pathname === "/running") {
    const cycle = url.searchParams.get("cycle");
    const list = [...jobs.values()].filter((j) => j.state === "running" && (!cycle || j.cycle_id === cycle)).map(({ timer, ...j }) => j);
    return send(200, list);
  }
  if (url.pathname === "/jobs-all") { // every job of a cycle, any state (truth for duplicate-effect checks)
    const cycle = url.searchParams.get("cycle");
    return send(200, [...jobs.values()].filter((j) => j.cycle_id === cycle).map(({ timer, ...j }) => j));
  }
  if (url.pathname === "/reset" && req.method === "POST") {
    for (const j of jobs.values()) finish(j, "cancelled");
    jobs.clear(); byKey.clear(); fenced.clear();
    return send(200, { ok: true });
  }
  send(404, { error: "not found" });
});
server.listen(PORT, "127.0.0.1", () => console.log(`job server on ${PORT}`));
