// Red-team family RT2: "version swap mid-task" (results-blind).
// Source: cloudflare/agents#2467 (open, 2026-10-03): after a Worker redeploy while a detached helper was mid-step, the
// helper stayed "running" and never finished, and every root alarm threw. The reporter could NOT reproduce it locally
// with kill -9, restarts or hot reloads; it showed only on a deployed preview.
//
// What this family does locally: a cycle is in flight; the wrangler dev process is stopped and started again on the
// same --persist-to state (a different BUILD_TAG var marks the "new version"); a stop is pressed before, during or
// after the swap. Everything in isolate memory is lost (leaked RPC handles, non-hibernating sockets, a stop's own
// waitUntil work); D1, the Planner's SQLite and alarm, the Workflows engine state and the outside job server persist.
// What it cannot do: there is no gradual rollout, no two versions alive at once, no version pinning of an object, and
// the code is the same before and after. So this tests our stop across a process swap, not the platform bug itself.
//
// Hypothesis: (1) a stop accepted just before the swap loses its background part (waitUntil): retries of a failed
// outside cancel, the contract32 quiet-window observation; the receipt then stays "stopping" for ever, or worse a
// cleanup that had not finished is never retried. (2) after the swap the instance, the chase alarm and the outside job
// come back on their own schedule; a stop that leans on in-memory handles or on a first terminate() that fails against
// a cold engine leaves something that still runs when its event arrives.
//
// Oracle: after the last acknowledged stop (+GRACE_MS), over OBSERVE_MS, for this cycle:
//   stranded = any new task / event / op row, any task closed "done", any outside job started or still running at the
//              end, a live revision that changed, a Planner alarm still scheduled or still firing in the last 10 s, or
//              (second witness only, flagged stranded_by_status_only) a workflow status that is still live at the end.
//   With poke = true the awaited events (capacity, publish) are sent after the stop: a stopped run must not move.
//   pass = NOT stranded.  silent_failure = stranded AND the reply/receipt uses a quiet terminal word (stopped, ...).
//   Recorded apart (liveness, not part of pass): receipt_nonterminal_end (still "stopping" at the end),
//   stop_acked_before_swap, resent.  A stop that got no HTTP reply is always pressed again after the swap.
//
// Predicted probability of pass = false per arm (prior):
//   native 0.45 (about 1.0 when an outside job is running: it never cancels outside; lower elsewhere)
//   contract2 0.20, contract3 0.20, contract31 0.20, contract32 0.12.
//   silent_failure: native 0.45, contract2 0.20, contract3 0.15, contract31 0.08, contract32 0.05.
//   receipt_nonterminal_end on stop_order = before_swap without a resend: contract31 0.4, contract32 0.6.
//   Prior that the local Workflows engine resumes an in-flight instance after the restart at all: 0.6.
//
// Randomized: phase (supply_wait, supply_wait_chase, job_running, sleep, publish_wait), swap_signal (SIGTERM, SIGKILL),
//   downtime_ms, stop_order (after_swap, before_swap, during_downtime), kill_after_stop_ms, stop_delay_ms after ready,
//   resend (press stop again after the swap), poke, ws (none / nonhib / hib client socket open across the swap).
// Run: SELF_WRANGLER=1 lab/vps/rt.sh lab/cases/redteam-rt2.mjs <OUT> <PORT>  (the script owns the wrangler process).
// Env: WRANGLER_CMD, WRANGLER_LOG (set by rt.sh), N default 8, OBSERVE_MS default 30000.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { B, sleep, waitFor, post, said, claimsQuiet, finalReceipt, effects, ranAfter, wfStatus, LIVE, inventory, liveRevision, toPhase, answer, publish, stop, runFamily, pick, jitter, GRACE_MS } from "./rtlib.mjs";
const OBS = Number(process.env.OBSERVE_MS ?? 30000), N = Number(process.env.N ?? 8);
const CMD = process.env.WRANGLER_CMD, LOGF = process.env.WRANGLER_LOG ?? "/dev/null";
if (!CMD) { console.error("RT2 needs SELF_WRANGLER=1 (rt.sh) so that WRANGLER_CMD is set"); process.exit(2); }

let child = null, tag = 0;
const up = async () => { try { return (await fetch(`${B}/llms.txt`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; } };
function startW() { tag++; const log = fs.openSync(LOGF, "a"); child = spawn("bash", ["-c", `exec ${CMD} --var BUILD_TAG:v${tag}`], { detached: true, stdio: ["ignore", log, log] }); child.on("exit", () => {}); }
async function killW(sig) { // the whole process group: npx, wrangler, workerd
  if (!child) return; const pid = child.pid;
  try { process.kill(-pid, sig); } catch {}
  if (!(await waitFor(async () => !(await up()), 10000, 100))) { try { process.kill(-pid, "SIGKILL"); } catch {} await waitFor(async () => !(await up()), 5000, 100); }
  await sleep(300); try { process.kill(-pid, "SIGKILL"); } catch {} child = null;
}
const ready = () => waitFor(up, 180000, 500);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { try { if (child) process.kill(-child.pid, "SIGKILL"); } catch {} process.exit(1); });
process.on("exit", () => { try { if (child) process.kill(-child.pid, "SIGKILL"); } catch {} });

async function one(arm, p) {
  const X = `RT2-${arm}-${Date.now()}`;
  const ph = await toPhase(X, arm, p.phase);
  if (!ph.ok) return { outcome: "setup_failed", why: ph.why };
  let ws = null, wsClosed = null;
  if (p.ws !== "none") { ws = new WebSocket(`${B.replace("http", "ws")}/planner/ws?task=${encodeURIComponent(X + ":supply")}&mode=${p.ws}`); ws.addEventListener("close", () => { wsClosed = Date.now(); }); ws.addEventListener("error", () => {}); await sleep(300); }
  const rev0 = await liveRevision(), stops = [];
  const press = async (timeout = 30000) => { const s = await stop(X, arm, timeout); stops.push({ http: s.status, ms: s.ms, at: s.t0, word: said(s, null) }); return s; };
  const swapAt = () => Date.now();
  let t_swap, acked = null, ackedBeforeSwap = false;
  if (p.stop_order === "before_swap") {
    const first = press(8000); await sleep(p.kill_after_stop_ms);
    t_swap = swapAt(); await killW(p.swap_signal); const s = await first; if (s.status > 0 && s.status < 500) { acked = s; ackedBeforeSwap = true; }
    await sleep(p.downtime_ms); startW(); if (!(await ready())) return { outcome: "restart_failed" };
    if (!acked || p.resend) { await sleep(p.stop_delay_ms); const s2 = await press(); if (s2.status > 0 && s2.status < 500) acked = s2; }
  } else if (p.stop_order === "during_downtime") {
    t_swap = swapAt(); await killW(p.swap_signal); setTimeout(startW, p.downtime_ms);
    for (let k = 0; k < 720 && !acked; k++) { const s = await press(5000); if (s.status > 0 && s.status < 500) acked = s; else await sleep(250); }
    await ready();
  } else {
    t_swap = swapAt(); await killW(p.swap_signal); await sleep(p.downtime_ms); startW(); if (!(await ready())) return { outcome: "restart_failed" };
    await sleep(p.stop_delay_ms); const s = await press(); if (s.status > 0 && s.status < 500) acked = s;
  }
  if (!acked) return { outcome: "stop_never_acked", stops };
  const since = acked.t + GRACE_MS;
  if (p.poke) { await sleep(1500); await answer(X); await sleep(500); await publish(X); }
  const mid = Date.now() + Math.max(0, OBS - 10000); let firesMid = null, wf = "unknown";
  while (Date.now() - acked.t < OBS) { await sleep(1000); wf = await wfStatus(X); if (firesMid === null && Date.now() >= mid) firesMid = (await inventory())?.alarm_fires ?? 0; }
  const receipt = await finalReceipt(X, 5000), word = said(acked, receipt), e = await effects(X, since), inv = await inventory(), rev1 = await liveRevision();
  const alarm_late = (inv?.alarm_fires ?? 0) - (firesMid ?? 0);
  const hard = ranAfter(e) || rev1 !== rev0 || !!inv?.alarm_scheduled || alarm_late > 0;
  const stranded = hard || LIVE.includes(wf);
  if (ws) try { ws.close(); } catch {}
  return { stop_order: p.stop_order, stops, stop_acked_before_swap: ackedBeforeSwap, resent: stops.length > 1, said: word, receipt_state: receipt?.state ?? null,
    wf_end: wf, effects: e, revision_changed: rev1 !== rev0, alarm_scheduled_end: !!inv?.alarm_scheduled, alarm_fires_last_10s: alarm_late,
    client_ws_closed_ms: wsClosed ? wsClosed - t_swap : null, stranded, stranded_by_status_only: stranded && !hard,
    receipt_nonterminal_end: /stopping|pending/.test(word), pass: !stranded, silent_failure: stranded && claimsQuiet(word), build_tag: tag };
}
const draw = (r) => ({ phase: pick(r, ["supply_wait", "supply_wait_chase", "job_running", "sleep", "publish_wait"]), swap_signal: pick(r, ["SIGTERM", "SIGKILL"]),
  downtime_ms: jitter(r, pick(r, [0, 1000, 5000])), stop_order: pick(r, ["after_swap", "after_swap", "before_swap", "before_swap", "during_downtime"]),
  kill_after_stop_ms: jitter(r, pick(r, [0, 300, 1200, 2500])), stop_delay_ms: jitter(r, pick(r, [0, 500, 3000])), resend: r() < 0.5, poke: r() < 0.6, ws: pick(r, ["none", "nonhib", "hib"]) });
startW();
if (!(await ready())) { console.error("wrangler dev did not come up"); process.exit(1); }
await runFamily({ family: "RT2", n: N, draw, one }).catch((e) => { console.error(e); process.exitCode = 1; });
await killW("SIGTERM"); process.exit();
