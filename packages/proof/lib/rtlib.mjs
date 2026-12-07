// Shared helpers for the red-team-2 families (redteam-rt1b.mjs, redteam-rt2.mjs ... redteam-rt6.mjs).
// Written results-blind: oracles come from reports/cases/STOP_SPEC_DECISIONS.md and the source issue reports,
// not from what any arm currently answers.
// Env (all runners): PW_URL, JOB_URL, PROXY_URL or JOB_PROXY_PORT, OUT, ARMS, N (cases per arm), SEED,
//   OBSERVE_MS, ADMIN_TOKEN / STOP_TOKEN (hosted lab only).
// Design: parameters are drawn once per case index from a seeded generator and the same draw is run on every arm
// (paired comparison). Rows are appended to OUT as JSON lines; a rerun skips (arm, case) pairs already written.
import fs from "node:fs";

export const B = process.env.PW_URL, J = process.env.JOB_URL;
export const PX = process.env.PROXY_URL ?? (process.env.JOB_PROXY_PORT ? `http://127.0.0.1:${process.env.JOB_PROXY_PORT}` : null);
export const OUT = process.env.OUT ?? "/dev/stdout";
export const ARMS = (process.env.ARMS ?? "native,contract2,contract3,contract31,contract32").split(",");
export const SEED = Number(process.env.SEED ?? 20261201);
export const CORE = [160, 160, 160, 160, 160, 96, 64];
export const DEMAND = { week: "2026-W49", days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], orders_p50: [1800, 1650, 1700, 1750, 2100, 1200, 800] };
export const GRACE_MS = Number(process.env.GRACE_MS ?? 500); // writes already in flight when the stop reply left are not "after stop"
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const HDR = { ...(process.env.ADMIN_TOKEN ? { "x-admin-token": process.env.ADMIN_TOKEN } : {}), ...(process.env.STOP_TOKEN ? { authorization: `Bearer ${process.env.STOP_TOKEN}` } : {}) };
export async function post(u, b = {}, timeout = 30000) {
  const t0 = Date.now();
  try {
    const r = await fetch(u, { method: "POST", body: JSON.stringify(b), headers: HDR, signal: AbortSignal.timeout(timeout) });
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t.slice(0, 200); }
    return { status: r.status, body: j, t0, t: Date.now(), ms: Date.now() - t0 };
  } catch (e) { return { status: 0, body: String(e).slice(0, 120), t0, t: Date.now(), ms: Date.now() - t0 }; }
}
export async function get(u, timeout = 10000) { return (await fetch(u, { headers: HDR, signal: AbortSignal.timeout(timeout) })).json(); }
export async function tryGet(u, timeout = 10000) { try { return await get(u, timeout); } catch { return null; } }
export async function waitFor(fn, ms = 15000, step = 150) {
  const t = Date.now();
  while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); }
  return null;
}

// seeded generator (mulberry32) and draws
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export const pick = (r, a) => a[Math.floor(r() * a.length)];
export const jitter = (r, v, share = 0.2) => Math.max(0, Math.round(v * (1 + (r() * 2 - 1) * share)));

// ---- what did the system say? ----
// The receipt wins when one exists, otherwise the stop reply. A bare HTTP 200 with no verdict word is read as an
// unqualified "done" (the RT1 convention): the caller asked "stop X" and got OK.
export function said(reply, receipt) {
  if (receipt && typeof receipt.state === "string" && receipt.state !== "none") return receipt.state;
  if (!reply || reply.status === 0) return "no_reply";
  if (reply.status >= 400) return `http_${reply.status}`;
  const v = reply.body?.verdict ?? reply.body?.state;
  if (typeof v === "string") return v;
  return reply.status === 202 ? "stopping" : "implicit_ok";
}
const HONEST = /stopping|pending|unknown|fail|error|partial|in[_ -]?progress|not[_ -]?confirmed|^http_|^no_reply$|^none$|no[_ -]?run/i;
export const claimsStopped = (s) => s === "stopped" || s === "implicit_ok";
// "quiet" = any terminal word that tells the user nothing of this run is still going (stopped, completed..., already finished, timed out)
export const claimsQuiet = (s) => !HONEST.test(s);
export const receiptOf = async (X) => { const r = await tryGet(`${B}/cycles/${X}/receipt`); return r && r.state !== "none" ? r : null; };
export async function finalReceipt(X, waitMs = 20000) { // wait for the receipt to leave "stopping"
  let r = null; const t = Date.now();
  do { r = await receiptOf(X); if (!r || !/stopping|pending/.test(r.state)) break; await sleep(500); } while (Date.now() - t < waitMs);
  return r;
}

// ---- what did the run do? (effects, not status()) ----
const STOP_KINDS = new Set(["stop", "stop_outside_background"]); // written by the stop path itself
export async function effects(X, since) {
  const o = { new_events: 0, new_event_kinds: [], new_tasks: 0, tasks_done_after: 0, new_ops: 0, jobs_total: 0, jobs_started_after: 0, jobs_done_after: 0, jobs_running: 0, tasks_total: 0, events_total: 0, cycle_row: false, error: null };
  try {
    const s = await get(`${B}/cycles/${X}/state`);
    o.cycle_row = !!s.cycle; o.tasks_total = (s.tasks ?? []).length; o.events_total = (s.events ?? []).length;
    const ev = (s.events ?? []).filter((e) => e.ts > since && !STOP_KINDS.has(e.kind));
    o.new_events = ev.length; o.new_event_kinds = [...new Set(ev.map((e) => `${e.kind}${e.task_id ? "@" + String(e.task_id).split(":").pop() : ""}`))];
    o.new_tasks = (s.tasks ?? []).filter((t) => t.opened_at > since).length;
    o.tasks_done_after = (s.tasks ?? []).filter((t) => t.closed_at > since && t.status === "done").length;
    o.new_ops = (s.ops ?? []).filter((x) => x.intent_at > since || x.accepted_at > since).length;
  } catch (e) { o.error = String(e).slice(0, 100); }
  try {
    const jobs = await get(`${J}/jobs-all?cycle=${encodeURIComponent(X)}`);
    o.jobs_total = jobs.length; o.jobs_started_after = jobs.filter((j) => j.started_at > since).length;
    o.jobs_done_after = jobs.filter((j) => j.state === "done" && j.ended_at > since).length;
    o.jobs_running = jobs.filter((j) => j.state === "running").length;
  } catch (e) { o.error = (o.error ?? "") + " jobs:" + String(e).slice(0, 60); }
  return o;
}
export const ranAfter = (e) => e.new_events > 0 || e.new_tasks > 0 || e.tasks_done_after > 0 || e.new_ops > 0 || e.jobs_started_after > 0 || e.jobs_running > 0;
export const wfStatus = async (X) => (await tryGet(`${B}/cycles/${X}/status`))?.status ?? "unknown";
export const LIVE = ["running", "queued", "waiting", "paused", "waitingForPause"];
export const inventory = () => tryGet(`${B}/planner/inventory`);
export const liveRevision = async () => (await tryGet(`${B}/admin/revision/current`))?.revision ?? null;
export const hook = (body) => (body ? post(`${B}/admin/hook`, body) : tryGet(`${B}/admin/hook`));
export const hookMem = () => tryGet(`${B}/admin/hook?planner=0`); // isolate memory only; never calls the Planner

// ---- driving a cycle to a known point ----
export const createCycle = (X, arm, faults = {}, withArm = arm === "contract32") => post(`${B}/cycles`, { cycle_id: X, faults, ...(withArm ? { arm } : {}) });
export const hasTask = (X, step, status, ms = 15000) => waitFor(async () => (await get(`${B}/cycles/${X}/state`)).tasks?.some((t) => t.step === step && (!status || t.status === status)), ms);
export const answer = (X) => post(`${B}/planner/answer`, { task: `${X}:supply`, core_hours: CORE });
export const publish = (X) => post(`${B}/cycles/${X}/publish`, { confirm_stop_will_not_cancel: true });
export const stop = (X, arm, timeout = 30000) => post(`${B}/cycles/${X}/stop`, { arm }, timeout);
// phases: supply_wait (inside waitForEvent "capacity"), supply_wait_chase (same, chase alarm armed, fault F2),
//   job_running (outside job accepted and running, fault F3 = 60 s jobs), sleep (inside step.sleep, test hook),
//   publish_wait (inside waitForEvent "publish"), retry_delay (reconcile attempt failed, waiting to retry, fault F3)
export async function toPhase(X, arm, phase, extra = {}) {
  const faults = { ...extra };
  if (phase === "supply_wait_chase") faults.f2 = true;
  if (phase === "job_running" || phase === "retry_delay") faults.f3 = true;
  if (phase === "sleep") faults.test_sleep_ms ??= 20000;
  const c = await createCycle(X, arm, faults);
  if (c.status !== 200) return { ok: false, why: `create ${c.status}`, faults };
  if (!(await hasTask(X, "supply"))) return { ok: false, why: "no supply task", faults };
  if (phase.startsWith("supply_wait")) { await sleep(300); return { ok: true, faults }; }
  const a = await answer(X);
  if (a.status !== 200) return { ok: false, why: `answer ${a.status}`, faults };
  if (phase === "sleep") return { ok: !!(await hasTask(X, "supply", "done")), why: "supply not closed", faults, sleep_started: Date.now() };
  if (phase === "job_running" || phase === "retry_delay") return { ok: !!(await waitFor(async () => (await get(`${J}/jobs-all?cycle=${encodeURIComponent(X)}`)).some((j) => j.state === "running"))), why: "no outside job", faults };
  if (phase === "publish_wait") return { ok: !!(await hasTask(X, "reconcile", "done", 20000)), why: "reconcile not done", faults };
  return { ok: false, why: `unknown phase ${phase}`, faults };
}
export async function resetAll() {
  await post(`${B}/admin/hook`, { stall: null, clear: true });
  await post(`${B}/admin/reset`); await post(`${J}/reset`); if (PX) await post(`${PX}/_reset`);
  await post(`${B}/admin/hook`, { planner: { alarm_fault: "", clear_ws: true } });
}
export const init = () => post(`${B}/admin/init`, { demand: DEMAND });

// ---- the family loop ----
export async function runFamily({ family, n, draw, one, arms = ARMS, before }) {
  const r = rng(SEED), cases = Array.from({ length: n }, (_, i) => ({ i, params: draw(r, i) }));
  const done = new Set(OUT !== "/dev/stdout" && fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8").trim().split("\n").filter(Boolean).map((l) => { const x = JSON.parse(l); return `${x.arm}|${x.case}`; }) : []);
  await init();
  for (const c of cases) for (const arm of arms) {
    if (done.has(`${arm}|${c.i}`)) continue;
    let row;
    try { if (before) await before(arm, c.params); await resetAll(); row = await one(arm, c.params, c.i); }
    catch (e) { row = { outcome: "harness_error", error: String(e?.stack ?? e).slice(0, 300) }; }
    row = { family, arm, case: c.i, seed: SEED, params: c.params, outcome: "ran", ...row, ts: new Date().toISOString() };
    fs.appendFileSync(OUT, JSON.stringify(row) + "\n");
    console.error(family, arm, c.i, row.outcome, "pass=" + row.pass, "silent=" + row.silent_failure);
  }
}
