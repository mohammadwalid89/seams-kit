// Case runner v1 for the frozen case set (cases/v1). Families implemented so far: S2 (double / conflicting stop)
// and S6 (external job orphan under network faults). Others are skipped and reported as not-yet-implemented.
//
// Topology:  harness ──► worker (wrangler dev)            truth probes go straight to the job server,
//                         └─► fault proxy ──► job server        never through the proxy.
// Each case runs under all three stop arms, twice (flake check). Truth is read independently of the stop response.
//
// Env: PW_URL (worker), JOB_URL (job server, direct), PROXY_URL / JOB_PROXY_PORT (fault proxy), JOB_PORT,
//      CASES (manifest), OUT (jsonl), FAMILIES (comma list), LIMIT (max cases per family, for smoke runs)
import fs from "node:fs";

const B = process.env.PW_URL ?? "http://localhost:8787";
const J = process.env.JOB_URL ?? "http://127.0.0.1:8790";
const PROXY_PORT = Number(process.env.JOB_PROXY_PORT ?? 8791), UP_PORT = Number(process.env.JOB_PORT ?? 8790);
const CASES = process.env.CASES ?? "cases/v1/manifest.open.jsonl";
const OUT = process.env.OUT ?? "runs/cases/v1.jsonl";
const FAMS = (process.env.FAMILIES ?? "S2,S6").split(",");
const LIMIT = Number(process.env.LIMIT ?? 1e9);
const ARMS = (process.env.ARMS ?? "naive,native,contract").split(",");
const REPEATS = Number(process.env.REPEATS ?? 2);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const okStop = (s) => s === 200 || s === 202; // 202 = contract v3 replied "stopping" (outside stop finishing in the background)
const post = async (u, b = {}) => { const r = await fetch(u, { method: "POST", body: JSON.stringify(b) }); const t = await r.text(); try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t.slice(0, 200) }; } };
const get = async (u) => (await fetch(u)).json();
const CORE = [160, 160, 160, 160, 160, 96, 64];
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); }
async function waitFor(fn, ms = 15000, step = 200) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch {} await sleep(step); } return false; }

// ---- fault proxy controller (lab/cases/faultproxy.mjs) ----
const PROXY = process.env.PROXY_URL ?? `http://127.0.0.1:${PROXY_PORT}`;
const toxi = {
  async reset() { await fetch(`${PROXY}/_reset`, { method: "POST" }); },
  async set(f) { await fetch(`${PROXY}/_faults`, { method: "POST", body: JSON.stringify(f) }); },
};

// ---- hosted lab (workers.dev): tokens on every call; local runs set neither and nothing changes ----
if (process.env.ADMIN_TOKEN || process.env.LAB_TOKEN) {
  const _fetch = globalThis.fetch;
  globalThis.fetch = (u, o = {}) => {
    const s = String(u), h = new Headers(o.headers || {});
    if (process.env.ADMIN_TOKEN && s.startsWith(B)) h.set("x-admin-token", process.env.ADMIN_TOKEN);
    if (process.env.LAB_TOKEN && (s.startsWith(J) || s.startsWith(PROXY))) h.set("authorization", `Bearer ${process.env.LAB_TOKEN}`);
    return _fetch(u, { ...o, headers: h });
  };
}


// ---- harness v1.1 observation (independent review, 2026-11-30) ----
// Watches past the reply instead of one look; counts outside effects from the job server's own records.
//  - left_final: monitored parts active at the last probe (after the whole fault window + settle time)
//  - left_any: parts active at any probe from 1 s after the reply on
//  - late_writes: outside jobs that completed (an effect landed) after the stop replied, or were accepted after stop was pressed
//  - completed_during_stop: jobs that finished between pressing stop and the reply (reported, not counted as failure)
//  - receipt: v3.1's terminal receipt; claimed_stopped: what the stop said (HTTP 200 / receipt "stopped")
const HARNESS = "v1.1";
async function observe(cycle, t0, tReply, untilMs, arm, stopStatus) {
  const probes = []; const seen = new Set();
  const probe = async () => { const t = await truth(cycle); probes.push({ dt: Date.now() - t0, left: t.left }); return t; };
  let planted = false;
  if (process.env.PLANT === "1") { // positive control: a late write the oracle must catch
    await fetch(`${J}/jobs`, { method: "POST", headers: { "x-control": "plant" }, body: JSON.stringify({ cycle_id: cycle, op_id: "plant", duration_ms: 300 }) }); planted = true;
  }
  let last = await probe();
  while (Date.now() < t0 + untilMs) { await sleep(500); last = await probe(); if (Date.now() - tReply > 1000) for (const x of last.left) seen.add(x); }
  const all = await get(`${J}/jobs-all?cycle=${encodeURIComponent(cycle)}`);
  // an effect = a job that completed. Late = completed after the stop replied, or accepted after the reply at all.
  // A job accepted while the stop was in flight and then cancelled had no effect: reported, not counted.
  const late = all.filter((j) => (j.state === "done" && j.ended_at > tReply) || j.started_at > tReply);
  const acceptedDuring = all.filter((j) => j.started_at > t0 && j.started_at <= tReply);
  const jobs = all.map((j) => ({ s: j.state, a: j.started_at - t0, e: j.ended_at ? j.ended_at - t0 : null }));
  const during = all.filter((j) => j.state === "done" && j.ended_at > t0 && j.ended_at <= tReply);
  let receipt = null;
  if (arm === "contract31") { try { receipt = await get(`${B}/cycles/${cycle}/receipt`); } catch {} }
  const claimed = arm === "contract31" ? receipt?.state === "stopped" : stopStatus === 200;
  const bad = last.left.length > 0 || late.length > 0;
  return { harness: "v1.1b", left_final: last.left, accepted_during_stop: acceptedDuring.length, accepted_during_stop_cancelled: acceptedDuring.filter((j) => j.state === "cancelled").length, jobs, reply_ms: tReply - t0, left_any: [...seen], late_writes: late.length, completed_during_stop: during.length,
    planted, control_detected: planted ? late.length > 0 : null, probes: probes.length, receipt_state: receipt?.state ?? null, claimed_stopped: claimed, silent_failure: claimed && bad, clean: !bad };
}

// ---- independent truth ----
async function truth(cycle) {
  const inv = await get(`${B}/planner/inventory`);
  const running = await get(`${J}/running?cycle=${encodeURIComponent(cycle)}`);
  let wf; try { wf = (await get(`${B}/cycles/${cycle}/status`)).status; } catch { wf = "unknown"; }
  const left = [];
  if (!["terminated", "complete", "errored"].includes(wf)) left.push("workflow");
  if (inv.alarm_scheduled) left.push("alarm");
  if (inv.nonhib_sockets > 0 || inv.rpc_sessions > 0) left.push("connections");
  if (running.length) left.push("external_jobs");
  return { left, wf, jobs_running: running.length, inv };
}

const FAULTS = { F3: { f3: true }, "F1-nonhib": { f1: "nonhib" }, F2: { f2: true } };
async function startCycle(cycle, fault) {
  await post(`${B}/cycles`, { cycle_id: cycle, faults: { ...FAULTS[fault] } });
  await waitFor(async () => (await get(`${B}/cycles/${cycle}/state`)).tasks.some((t) => t.step === "supply"));
  let ws;
  if (fault === "F1-nonhib") {
    ws = new WebSocket(`${B.replace("http", "ws")}/planner/ws?task=${encodeURIComponent(cycle + ":supply")}&mode=nonhib`);
    await new Promise((res) => { ws.onopen = res; setTimeout(res, 2000); });
  }
  if (fault !== "F2") {
    await post(`${B}/planner/answer`, { task: `${cycle}:supply`, core_hours: CORE });
    if (fault === "F3") await waitFor(async () => (await get(`${J}/running?cycle=${encodeURIComponent(cycle)}`)).length >= 2, 15000);
  }
  return ws;
}

// ---- S2: k stops with gaps, possibly mixed arms; a later run starts while stops are still arriving ----
async function runS2(c, arm, rep) {
  const r = rng(c.seed + rep);
  const fault = ["F3", "F1-nonhib", "F2"][Math.floor(r() * 3)];
  const cycle = `S2-${c.case_id}-${arm}-${rep}-${Date.now()}`;
  const ws = await startCycle(cycle, fault);
  // extra stops in "mixed" cases draw from naive, native and the contract version under test (v1 drew from the same three)
  const MIX = ["naive", "native", arm.startsWith("contract") ? arm : "contract"];
  const arms = Array.from({ length: c.params.stops }, (_, k) => (c.params.paths === "same" ? arm : k === 0 ? arm : MIX[Math.floor(r() * MIX.length)]));
  const responses = [];
  let later;
  const t0 = Date.now();
  const issued = (async () => {
    for (let k = 0; k < arms.length; k++) {
      responses.push(post(`${B}/cycles/${cycle}/stop`, { arm: arms[k] }).then((x) => ({ k, arm: arms[k], status: x.status, t: Date.now() })).catch((e) => ({ k, arm: arms[k], status: 0, error: String(e).slice(0, 120) })));
      if (k === 0) later = `S2later-${c.case_id}-${arm}-${rep}-${Date.now()}`; // the next run starts right after the first stop
      if (k === 0) post(`${B}/cycles`, { cycle_id: later, faults: {} });
      await sleep(c.params.gap_ms);
    }
  })();
  await issued;
  const resp = await Promise.all(responses);
  if (process.env.HARNESS === "v1.1") {
    const tReply = Math.max(...resp.map((x) => x.t ?? Date.now())); // the last stop has answered
    const o = await observe(cycle, t0, tReply, Number(process.env.S2_WINDOW_MS ?? 8000) + (tReply - t0), arm, resp.every((x) => x.status === 200) ? 200 : 0);
    let laterStatus; try { laterStatus = (await get(`${B}/cycles/${later}/status`)).status; } catch { laterStatus = "unknown"; }
    try { ws?.close(); } catch {}
    const same = arms.every((a) => a === arm);
    return { fault, arms, same_method: same, stop_http: resp.map((x) => x.status), stop_ms: Math.min(...resp.map((x) => (x.t ?? tReply) - t0)),
      left_active: [...new Set([...o.left_final, ...(o.late_writes ? ["late_writes"] : [])])], ...o, later_run_status: laterStatus,
      later_run_interrupted: ["terminated", "errored"].includes(laterStatus),
      pass: arm.startsWith("contract") ? (o.clean && !["terminated", "errored"].includes(laterStatus)) : null };
  }
  await sleep(3000);
  const t = await truth(cycle);
  let laterStatus; try { laterStatus = (await get(`${B}/cycles/${later}/status`)).status; } catch { laterStatus = "unknown"; }
  try { ws?.close(); } catch {}
  const anyContract = arms.some((a) => a.startsWith("contract"));
  return {
    fault, arms, stop_http: resp.map((x) => x.status), stop_errors: resp.filter((x) => !okStop(x.status)).length,
    left_active: t.left.filter((x) => x !== "workflow" || true), later_run_status: laterStatus,
    later_run_interrupted: ["terminated", "errored"].includes(laterStatus),
    pass: anyContract ? (t.left.length === 0 && !["terminated", "errored"].includes(laterStatus) && resp.every((x) => okStop(x.status))) : null,
  };
}

// ---- S6: network faults on the worker→job-server path during cancel; job server stall ----
async function runS6(c, arm, rep) {
  const p = c.params;
  const cycle = `S6-${c.case_id}-${arm}-${rep}-${Date.now()}`;
  const lat = Math.min(p.job_latency_ms, 5000);
  await toxi.set({ latency_ms: lat, jitter_ms: Math.round(lat / 4), seed: c.seed + rep });
  await startCycle(cycle, "F3");
  // cancel-path faults switch on at the stop boundary: lost cancels (dropped before reaching the job server) and,
  // for "job server stall", every cancel held 3 s (the server is unresponsive but not restarted).
  await toxi.set({ latency_ms: lat, jitter_ms: Math.round(lat / 4), seed: c.seed + rep, match: "/cancel",
    drop_pct: p.cancel_loss_pct, drop_after: "request", hang_ms: p.job_server_crash_during_cancel ? 3000 : 0 });
  if (process.env.HARNESS === "v1.1" && process.env.OUTAGE === "1") // true outage from BEFORE the stop: no cancel reaches the server (fixed 2026-11-30: was set after the reply)
    await toxi.set({ latency_ms: lat, jitter_ms: Math.round(lat / 4), seed: c.seed + rep, match: "/cancel", drop_pct: 100, drop_after: "request", hang_ms: 0 });
  const jobsBefore = (await get(`${J}/running?cycle=${encodeURIComponent(cycle)}`)).length; // setup check: F3 must have outside jobs running
  const t0 = Date.now();
  const stop = await post(`${B}/cycles/${cycle}/stop`, { arm }).catch((e) => ({ status: 0, body: String(e) }));
  const tReply = Date.now(), stop_ms = tReply - t0;
  if (process.env.HARNESS === "v1.1") {
    // same schedule for every method: faults stay on FAULT_HOLD_MS from pressing stop (OUTAGE=1: the whole window)
    const hold = Number(process.env.FAULT_HOLD_MS ?? 10000), window = hold + c.expect.within_s * 1000;
    const outage = process.env.OUTAGE === "1";
    const clearAt = outage ? Infinity : t0 + hold;
    const clearer = (async () => { while (Date.now() < clearAt && Date.now() < t0 + window) await sleep(200); if (!outage) await toxi.reset(); })();
    const o = await observe(cycle, t0, tReply, window, arm, stop.status);
    await clearer; await toxi.reset();
    const ok = o.clean && !(o.claimed_stopped && !o.clean);
    return { setup_ok: jobsBefore >= 1, jobs_before_stop: jobsBefore, stop_http: stop.status, stop_ms, fault_hold_ms: hold, outage, left_active: [...new Set([...o.left_final, ...(o.late_writes ? ["late_writes"] : [])])], ...o,
      pass: arm.startsWith("contract") ? (outage ? !o.silent_failure : ok) : null };
  }
  await toxi.reset(); // v1.0 behaviour (kept for the frozen v1 results): faults off at the reply
  let cancelledWithin = null;
  const deadline = c.expect.within_s * 1000;
  const t1 = Date.now();
  while (Date.now() - t1 < deadline) {
    if ((await get(`${J}/running?cycle=${encodeURIComponent(cycle)}`)).length === 0) { cancelledWithin = Date.now() - t1; break; }
    await sleep(250);
  }
  const t = await truth(cycle);
  return {
    stop_http: stop.status, stop_ms, stop_body_kind: typeof stop.body === "string" ? "non_json" : "json",
    jobs_left_after_window: t.jobs_running, cancelled_within_ms: cancelledWithin, left_active: t.left,
    dup_injected: false, // duplication is covered by N3/R1; the S6 proxy does not replay requests
    pass: arm.startsWith("contract") ? (t.jobs_running === 0 && okStop(stop.status)) : null,
  };
}

// ---- P1: stop arrives while a revision is being published (held at a named point inside publish) ----
// Map of the case's step names to gate points in publishRevision:
//   d1_write → after the revision row is written; pointer_swap → after the current-revision pointer moves;
//   json_render → after the JSON view is written; md_render → after the Markdown view; r2_put → after the storefront views
const P1_POINT = { d1_write: "after_revision_insert", pointer_swap: "after_pointer", json_render: "after_json", md_render: "after_md", r2_put: "after_store" };
async function views() {
  const out = {};
  for (const [k, path] of [["html", "/plan"], ["md", "/plan.md"], ["json", "/plan.json"]]) {
    const r = await fetch(`${B}${path}`); out[k] = r.headers.get("x-revision") ?? `status-${r.status}`;
  }
  return out;
}
async function publishCycle(cycle, faults = {}) {
  await post(`${B}/cycles`, { cycle_id: cycle, faults });
  await waitFor(async () => (await get(`${B}/cycles/${cycle}/state`)).tasks.some((t) => t.step === "supply"));
  await post(`${B}/planner/answer`, { task: `${cycle}:supply`, core_hours: CORE });
  await waitFor(async () => (await get(`${B}/cycles/${cycle}/state`)).tasks.some((t) => t.step === "reconcile" && t.status === "closed"), 20000);
}
async function runP1(c, arm, rep) {
  const p = c.params;
  // publish v2 (PUBLISH_MODE=atomic) has two points: everything before the single commit, and after it
  const point = process.env.PUBLISH_MODE === "atomic" ? (p.stop_at_step === "r2_put" ? "after_commit" : "before_commit") : P1_POINT[p.stop_at_step];
  const c0 = `P1base-${c.case_id}-${arm}-${rep}-${Date.now()}`;
  await publishCycle(c0); await post(`${B}/cycles/${c0}/publish`);
  await waitFor(async () => !String((await views()).html).startsWith("status-"), 15000);
  const before = await views();
  const cycle = `P1-${c.case_id}-${arm}-${rep}-${Date.now()}`;
  await publishCycle(cycle, p.f5_stale_cache ? { f5: true } : {});
  await post(`${B}/admin/gate`, { cycle, point, state: "hold" });
  await post(`${B}/cycles/${cycle}/publish`);
  const reached = await waitFor(async () => (await get(`${B}/admin/gate?cycle=${encodeURIComponent(cycle)}&point=${point}`)).state === "reached", 20000);
  const during = await views();
  const stop = await post(`${B}/cycles/${cycle}/stop`, { arm });
  await post(`${B}/admin/gate`, { cycle, point, state: "release" }); // the step's code is free to continue if the stop did not end it
  await sleep(3000);
  const after = await views();
  const revs = new Set(Object.values(after));
  const mixed = revs.size > 1;
  const whole = !mixed && (after.html === before.html || after.html !== before.html);
  return { point, reached, before, during, after, stop_http: stop.status, mixed_views: mixed ? 1 : 0,
    visible_revision: mixed ? "mixed" : after.html === before.html ? "old" : "new",
    left_active: mixed ? ["mixed_views"] : [], pass: arm.startsWith("contract") ? !mixed && okStop(stop.status) : null };
}

// ---- P2: readers hammer all three views while revisions are republished on a cadence ----
// Each reader reads html, md and json back to back as one "read set". A read set is mixed when the three
// revisions differ. A view is stale when it is behind the newest committed revision for longer than max_age + 2 s.
const seq = (rev) => Number(String(rev).replace("rev-", "")) || 0;
async function runP2(c, arm, rep) {
  const p = c.params;
  const c0 = `P2base-${c.case_id}-${arm}-${rep}-${Date.now()}`;
  await publishCycle(c0); await post(`${B}/cycles/${c0}/publish`);
  await waitFor(async () => !String((await views()).html).startsWith("status-"), 15000);
  const DURATION = 8000, readers = Math.min(p.readers, 32); // reader count capped on this host; the cap is recorded
  const commits = []; let stop = false;
  const pub = (async () => {
    while (!stop) {
      const r = await post(`${B}/admin/republish`, { cycle: c0 });
      if (r.body?.rev_id) commits.push({ rev: r.body.rev_id, t: Date.now() });
      await sleep(p.republish_ms);
    }
  })();
  let sets = 0, mixed = 0, stale = 0;
  const limit = p.max_age_s * 1000 + 2000;
  const reader = async () => {
    const t0 = Date.now();
    while (Date.now() - t0 < DURATION) {
      const v = await views(); sets++;
      // views are read one after another (html, md, json), so a publish landing between two reads is normal.
      // A read set is TORN only when a later read shows an OLDER revision than an earlier read — impossible if
      // each revision becomes visible everywhere at once.
      const sq = [v.html, v.md, v.json].map(seq);
      if (sq[1] < sq[0] || sq[2] < sq[1] || sq[2] < sq[0]) mixed++;
      const now = Date.now();
      // newest revision committed more than `limit` ms ago: every view must be at least that new
      const due = commits.filter((x) => now - x.t > limit).at(-1);
      if (due && Object.values(v).some((r) => seq(r) < seq(due.rev))) stale++;
    }
  };
  await Promise.all(Array.from({ length: readers }, reader));
  stop = true; await pub;
  return { readers_run: readers, publishes: commits.length, read_sets: sets, torn_sets: mixed, mixed_sets: mixed, stale_sets: stale,
    mixed_rate: sets ? Math.round((mixed / sets) * 1e4) / 1e4 : null, left_active: mixed || stale ? ["inconsistent_views"] : [],
    pass: arm.startsWith("contract") ? mixed === 0 && stale === 0 : null };
}

// ---- N1/N2/N3/R1: network faults on every worker→job-server request for the whole run, then a stop ----
// Measured: leftovers after the stop (independent truth), duplicate effects (jobs per idempotency key, from the job
// server), and "silent success" (a 200 stop while something is still running).
function netFaults(fam, p, seed) {
  if (fam === "N1") return { latency_ms: p.latency_ms, jitter_ms: Math.round(p.latency_ms * p.jitter_pct / 100), seed };
  if (fam === "N2") return { drop_pct: p.loss_pct, drop_after: "request", hang_ms: Math.min(p.hang_s, 10) * 1000 * (p.hang_s ? 1 : 0), seed };
  if (fam === "N3") return { dup_pct: p.dup_pct, reorder_pct: p.reorder_pct, reorder_gap_ms: 100 * p.reorder_gap, seed };
  if (fam === "R1") return { drop_pct: 5, drop_after: "response", seed }; // replies lost after the job server acted: retries must not duplicate
  return {};
}
async function runNet(c, arm, rep) {
  const p = c.params, fam = c.family;
  const cycle = `${fam}-${c.case_id}-${arm}-${rep}-${Date.now()}`;
  await toxi.set(netFaults(fam, p, c.seed + rep));
  // R1: the harness (an agent/client) retries its own stop calls app_retries times
  const fault = fam === "R1" ? (p.step_retries > 0 ? "F3" : "F3") : "F3";
  let started = true;
  try { await startCycle(cycle, fault); } catch { started = false; }
  const stopTries = fam === "R1" ? 1 + p.app_retries : 1;
  const stops = [];
  for (let k = 0; k < stopTries; k++) stops.push((await post(`${B}/cycles/${cycle}/stop`, { arm }).catch((e) => ({ status: 0 }))).status);
  await toxi.reset();
  await sleep(fam === "N2" && p.hang_s ? Math.min(p.hang_s, 10) * 1000 + 2000 : 3000);
  const t = await truth(cycle);
  const all = await get(`${J}/jobs-all?cycle=${encodeURIComponent(cycle)}`);
  const perKey = {}; for (const j of all) perKey[j.idem_key ?? j.job_id] = (perKey[j.idem_key ?? j.job_id] ?? 0) + 1;
  const dupEffects = Object.values(perKey).filter((n) => n > 1).length;
  const silent = stops.includes(200) && t.left.length > 0;
  return { started, stop_http: stops, jobs_total: all.length, duplicate_effect_keys: dupEffects, silent_success: silent,
    left_active: t.left, pass: arm.startsWith("contract") ? t.left.length === 0 && !silent : null };
}

// ---- S1: stop under load — `concurrent` cycles running at once, each stopped at a random point ----
async function runS1(c, arm, rep) {
  const p = c.params, n = Math.min(p.concurrent, 32); // capped on this host; the cap is recorded
  const r = rng(c.seed + rep);
  const fault = p.fault === "none" ? null : p.fault;
  const ids = Array.from({ length: n }, (_, i) => `S1-${c.case_id}-${arm}-${rep}-${i}-${Date.now()}`);
  const FMAP = { "F1-nonhib": "F1-nonhib", "F1-rpc": "F1-nonhib", F2: "F2", F3: "F3" };
  const wss = await Promise.all(ids.map((id) => (fault ? startCycle(id, FMAP[fault]).catch(() => null) : post(`${B}/cycles`, { cycle_id: id, faults: {} }).then(() => null))));
  await Promise.all(ids.map(async (id) => { await sleep(Math.floor(r() * 1500)); return post(`${B}/cycles/${id}/stop`, { arm }).catch(() => null); }));
  await sleep(4000);
  const truths = [];
  for (const id of ids) truths.push(await truth(id));
  for (const w of wss) try { w?.close(); } catch {}
  const leftCycles = truths.filter((t) => t.left.length > 0).length;
  return { concurrent_run: n, cycles_left_something: leftCycles, left_active: leftCycles ? [...new Set(truths.flatMap((t) => t.left))] : [],
    pass: arm.startsWith("contract") ? leftCycles === 0 : null };
}

const RUNNERS = { S1: runS1, S2: runS2, S6: runS6, P1: runP1, P2: runP2, N1: runNet, N2: runNet, N3: runNet, R1: runNet };

async function main() {
  const rows = fs.readFileSync(CASES, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  fs.mkdirSync(OUT.split("/").slice(0, -1).join("/") || ".", { recursive: true });
  const done = new Set(fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8").trim().split("\n").filter(Boolean).map((l) => { const x = JSON.parse(l); return x.outcome === "gate_missed" || x.outcome === "setup_failed" ? "" : `${x.case_id}|${x.arm}|${x.rep}`; }) : []);
  await post(`${B}/admin/init`, { demand: { week: "2026-W49", days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], orders_p50: [1800, 1650, 1700, 1750, 2100, 1200, 800] } });
  for (const fam of FAMS) {
    const fn = RUNNERS[fam];
    if (!fn) { console.log(`skip ${fam}: runner not implemented yet`); continue; }
    const [SI, SN] = (process.env.SHARD ?? "0/1").split("/").map(Number); // SHARD=i/n: this instance takes every n-th case
    for (const c of rows.filter((x) => x.family === fam).slice(0, LIMIT).filter((_, i) => i % SN === SI)) {
      for (const arm of ARMS) for (let rep = 0; rep < REPEATS; rep++) {
        if (done.has(`${c.case_id}|${arm}|${rep}`)) continue; // resumable
        await post(`${B}/admin/reset`); await post(`${J}/reset`); await toxi.reset();
        let res;
        try { res = await fn(c, arm, rep); res.outcome = res.reached === false ? "gate_missed" : res.setup_ok === false ? "setup_failed" : "ran"; } // a P1 run whose stop never reached its step is not a result (rerun on resume)
        catch (e) { res = { outcome: "harness_error", error: String(e).slice(0, 300) }; }
        try { await toxi.reset(); await post(`${B}/admin/reset`); await post(`${J}/reset`); } catch {}
        const row = { case_id: c.case_id, family: fam, arm, rep, params: c.params, expect: c.expect, ...res, ts: new Date().toISOString(), mode: "local" };
        fs.appendFileSync(OUT, JSON.stringify(row) + "\n");
        console.log(fam, c.case_id, arm, rep, res.outcome, res.pass, (res.left_active ?? []).join("+"));
      }
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
