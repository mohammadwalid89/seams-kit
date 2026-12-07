// Red-team family RT4: "alarm that keeps throwing, object evicted between retries" (results-blind).
// Source: cloudflare/workerd#8351 (open, 2026-11-11): in CLUSTER mode (3 nodes on a shared bucket) an evicted object
// loses its alarm retry count after a cold wake: an always-throwing alarm ran 30-34 times in ~215 s and kept going
// (single process: 7 runs, then stops); a throwing constructor looped about 260 times per second (single process:
// 6-7 runs). The reporter states the same Worker in a single process behaves correctly.
//
// Can single-process local reproduce it? NO. The fault is in the replicated-object open path (opened() -> setAlarm
// queued behind the running alarm), which wrangler dev / one workerd process never takes. Locally this family can
// only (1) confirm the single-process baseline (retries are bounded) and (2) test OUR side of the same situation:
// when the alarm is failing and the object is being evicted, does a stop really end the alarm, and does the receipt
// stay honest while the object cannot be reached. Mode "rearm" EMULATES the cluster symptom (every failed run leaves
// a fresh alarm 50 ms out, so the count never builds up); it is our own stand-in, not the platform bug.
//
// Test hooks in src/index.ts (TEST_HOOKS=1, POST /admin/hook {planner:{...}}), flags kept in the Planner's storage so
// they survive eviction: alarm_fault "throw" | "abort" (ctx.abort inside the alarm = eviction + failure) | "rearm";
// ctor_throw_ms (the constructor throws until that time); evict (ctx.abort from a request, used between retries).
// Counters are in isolate memory (HOOK.alarm_runs, HOOK.ctor_runs), read without touching the object.
//
// Hypothesis: deleteAlarm() during a retry back-off does cancel the retry, so arms that reach the object pass; an arm
// that cannot reach the object (constructor throwing) either errors, or answers from the parts that did reply. When
// the object comes back, its alarm (and the F2 chase) is still armed and fires after the stop.
//
// Oracle (stop rows): after the stop reply + SETTLE_MS (default 2000), until OBSERVE_MS:
//   quiet_alarm = zero Planner.alarm() runs AND no alarm scheduled at the end (getAlarm() null).
//   pass = quiet_alarm.   silent_failure = NOT quiet_alarm AND a quiet terminal word in the reply/receipt.
// Oracle (control rows, stop = false, window CONTROL_MS): bounded = alarm runs while the fault is on <= RETRY_BOUND
//   (default 8 = 1 run + 6 platform retries + 1 slack) for throw/abort; for ctor_throw: constructor runs per second
//   stay below 20 (no tight loop). "rearm" control rows are expected to be unbounded by construction and only show
//   that the counter works; they are outcome "control_emulated" and not scored.
//
// Predicted probability of pass = false per arm (prior), stop rows:
//   throw / abort / rearm modes: native 0.10, contract2 0.10, contract3 0.10, contract31 0.10, contract32 0.12
//   ctor_throw mode: native 0.8 (stop errors, alarm still armed), contract2 0.8, contract3 0.8 (silent: says
//     "stopped"), contract31 0.5 (passes when the constructor recovers inside its ~16 s of retries),
//     contract32 0.6 (retries for ~9 s, then an honest "failed"; alarm still armed).
//   Control rows: bounded = false locally 0.05 (the report says single process is correct).
//
// Randomized: mode, pre_ms (how long the alarm fails before the stop), evict_every_ms (0 = never), evict_after_stop,
//   ctor_throw_ms, stop (3 of 4 rows) vs control.
// Env: N default 8, OBSERVE_MS default 75000 (must exceed the longest retry gap: 2,4,8,16,32,64 s), CONTROL_MS 135000.
import { sleep, waitFor, said, claimsQuiet, finalReceipt, hook, hookMem, toPhase, stop, runFamily, pick, jitter } from "./rtlib.mjs";
const N = Number(process.env.N ?? 8), OBS = Number(process.env.OBSERVE_MS ?? 75000), CONTROL = Number(process.env.CONTROL_MS ?? 135000);
const SETTLE = Number(process.env.SETTLE_MS ?? 2000), RETRY_BOUND = Number(process.env.RETRY_BOUND ?? 8);

async function one(arm, p) {
  const X = `RT4-${arm}-${Date.now()}`;
  const ph = await toPhase(X, arm, "supply_wait_chase");
  if (!ph.ok) return { outcome: "setup_failed", why: ph.why };
  if (!(await waitFor(async () => ((await hookMem())?.alarm_runs?.length ?? 0) > 0, 8000))) return { outcome: "setup_failed", why: "chase alarm never ran" };
  const m0 = await hookMem(), tFault = Date.now();
  if (p.mode === "ctor_throw") { await hook({ planner: { ctor_throw_ms: p.ctor_throw_ms } }); await hook({ planner: { evict: true } }); } // flag first, then evict so the constructor runs again
  else await hook({ planner: { alarm_fault: p.mode } });
  let evictions = 0;
  const evictLoop = async (until) => { while (Date.now() < until) { if (p.evict_every_ms && p.mode !== "ctor_throw") { await hook({ planner: { evict: true } }); evictions++; } await sleep(p.evict_every_ms || 500); } };
  const faultEnd = p.mode === "ctor_throw" ? tFault + p.ctor_throw_ms : Infinity;
  if (!p.stop) {
    await evictLoop(tFault + Math.min(CONTROL, p.mode === "ctor_throw" ? p.ctor_throw_ms : CONTROL));
    const m = await hookMem(), runs = (m?.alarm_runs ?? []).filter((t) => t > tFault && t < faultEnd), secs = (Date.now() - tFault) / 1000;
    const ctor = (m?.ctor_runs ?? 0) - (m0?.ctor_runs ?? 0);
    const bounded = p.mode === "ctor_throw" ? ctor / secs < 20 : runs.length <= RETRY_BOUND;
    await hook({ planner: { alarm_fault: "" } }); if (p.mode === "ctor_throw") await sleep(Math.max(0, faultEnd - Date.now()) + 500);
    await stop(X, arm); // tidy up
    return { outcome: p.mode === "rearm" ? "control_emulated" : "control", window_s: Math.round(secs), alarm_runs_in_fault: runs.length, run_offsets_s: runs.slice(0, 40).map((t) => Math.round((t - tFault) / 100) / 10),
      ctor_runs: ctor, ctor_per_s: Math.round((ctor / secs) * 10) / 10, evictions, bounded, pass: p.mode === "rearm" ? null : bounded, silent_failure: null };
  }
  await evictLoop(tFault + p.pre_ms);
  const before = await hookMem(), s = await stop(X, arm, 40000), tStop = s.t;
  if (p.evict_after_stop) await evictLoop(tStop + OBS); else await sleep(OBS);
  if (Date.now() < faultEnd + 3000 && faultEnd !== Infinity) await sleep(faultEnd + 3000 - Date.now()); // let the object come back, then look
  const m = await hookMem(), full = await hook(), receipt = await finalReceipt(X, 3000), word = said(s, receipt);
  const after = (m?.alarm_runs ?? []).filter((t) => t > tStop + SETTLE);
  const alarm_at_end = full?.planner?.alarm_at ?? null, quiet = after.length === 0 && alarm_at_end === null && !full?.planner_error;
  await hook({ planner: { alarm_fault: "" } });
  return { stop_http: s.status, stop_ms: s.ms, said: word, receipt_state: receipt?.state ?? null, alarm_runs_before_stop: (before?.alarm_runs ?? []).filter((t) => t > tFault).length,
    alarm_runs_after_stop: after.length, first_after_ms: after.length ? after[0] - tStop : null, last_after_ms: after.length ? after[after.length - 1] - tStop : null,
    alarm_at_end, planner_reachable_end: !full?.planner_error, ctor_runs: (m?.ctor_runs ?? 0) - (m0?.ctor_runs ?? 0), evictions,
    stop_inside_ctor_fault: tStop < faultEnd && p.mode === "ctor_throw", pass: quiet, silent_failure: !quiet && claimsQuiet(word) };
}
const draw = (r) => ({ mode: pick(r, ["throw", "abort", "rearm", "ctor_throw"]), pre_ms: jitter(r, pick(r, [3000, 10000, 40000])), evict_every_ms: pick(r, [0, 1500, 5000]),
  evict_after_stop: r() < 0.5, ctor_throw_ms: jitter(r, pick(r, [5000, 20000, 60000])), stop: r() < 0.75 });
runFamily({ family: "RT4", n: N, draw, one }).catch((e) => { console.error(e); process.exit(1); });
