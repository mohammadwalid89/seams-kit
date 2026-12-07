// Red-team family RT6: "stop while the instance sleeps or waits, judged by effects" (results-blind).
// Source: cloudflare/workers-sdk#16963 (open, 2026-11-16): under wrangler dev, instance.status() stays "running"
// during step.sleep, step.waitForEvent and step retry delays; "waiting" (the documented state) is never set by the
// local engine. Reported on wrangler 4.163.0; this repo pins 4.169.0 (versions.lock.md), so the family measures it.
//
// Why it matters here: a stop that branches on status(), or a test that reads status() to decide "the run is over",
// sees a different value locally and hosted for the same moment. So this family never uses status() as the judge.
//
// What it does: the cycle is brought into one of the waits (waitForEvent "capacity", waitForEvent "publish",
// step.sleep through the test hook faults.test_sleep_ms, or the reconcile retry delay with fault F3); the stop is
// pressed stop_offset_ms into the wait; then the thing the instance was waiting for is delivered (the event is sent,
// or the sleep is allowed to run out) and the later events are sent too, so a run that is still alive would move.
//
// Oracle (effects only), after the stop reply + GRACE_MS, until the wait would have ended + SETTLE_MS:
//   moved = any new task / event / op row, any task closed "done", any outside job started or still running at the
//           end, or a changed live revision.
//   pass = NOT moved.   silent_failure = moved AND a quiet terminal word in the reply/receipt.
// Flags (reliance on status(), not part of pass):
//   status_at_stop           what status() said inside the wait ("waiting" is the documented value)
//   local_waiting_gap        status_at_stop is not "waiting" (the issue reproduces on this version)
//   status_only_verdict      what a judge using status() alone would have said (terminal = stopped)
//   status_disagrees         status_only_verdict differs from the effects verdict
//   arm_reads_status         source audit at the time of writing: the arm's stop path calls status()
//                            (contract31: stopParts; contract32: stopCycleV32 already-finished check, cleanup and
//                            observe32; native, contract2, contract3: terminate() only)
//   receipt_cites_status     the receipt carries a workflow status string
//   honest_but_not_done      the receipt ends "failed"/"stopping" although nothing moved (a status-driven false alarm)
//
// Predicted probability per arm (prior):
//   pass = false: native 0.12, contract2 0.08, contract3 0.08, contract31 0.08, contract32 0.06
//   local_waiting_gap: 0.9 on every arm (independent of the arm).  status_disagrees: 0.15.
//   honest_but_not_done: contract31 0.10, contract32 0.12 (they wait for a terminal status); others n/a.
//   Hosted, same script: local_waiting_gap 0.05; pass = false about the same as local.
//
// Randomized: wait_kind, stop_offset_ms, sleep_ms, poke_delay_ms, poke (deliver the awaited event or not).
// Env: N default 12, SETTLE_MS default 10000. Runs unchanged against a hosted lab (PW_URL, ADMIN_TOKEN, JOB_URL).
import { sleep, said, claimsQuiet, finalReceipt, effects, ranAfter, wfStatus, liveRevision, toPhase, answer, publish, stop, runFamily, pick, jitter, GRACE_MS } from "./rtlib.mjs";
const N = Number(process.env.N ?? 12), SETTLE = Number(process.env.SETTLE_MS ?? 10000);
const PHASE = { event_capacity: "supply_wait", event_publish: "publish_wait", sleep: "sleep", retry_delay: "retry_delay" };
const READS_STATUS = { native: false, contract2: false, contract3: false, contract31: true, contract32: true };
const TERMINAL = ["terminated", "complete", "errored"];

async function one(arm, p) {
  const X = `RT6-${arm}-${Date.now()}`;
  const ph = await toPhase(X, arm, PHASE[p.wait_kind], p.wait_kind === "sleep" ? { test_sleep_ms: p.sleep_ms } : {});
  if (!ph.ok) return { outcome: "setup_failed", why: ph.why };
  const rev0 = await liveRevision();
  await sleep(p.wait_kind === "retry_delay" ? Math.min(p.stop_offset_ms, 700) : p.stop_offset_ms);
  const status_at_stop = await wfStatus(X);
  const s = await stop(X, arm), since = s.t + GRACE_MS;
  const waitEnds = p.wait_kind === "sleep" ? (ph.sleep_started ?? s.t) + p.sleep_ms : s.t + p.poke_delay_ms;
  if (p.poke) { // deliver what the instance was waiting for, then everything after it
    await sleep(p.poke_delay_ms);
    if (p.wait_kind === "event_capacity") await answer(X);
    await sleep(400); await publish(X);
  }
  while (Date.now() < waitEnds + SETTLE) await sleep(500);
  const status_end = await wfStatus(X), receipt = await finalReceipt(X, 8000), word = said(s, receipt), e = await effects(X, since), rev1 = await liveRevision();
  const moved = ranAfter(e) || rev1 !== rev0, statusSaysStopped = TERMINAL.includes(status_end);
  return { stop_http: s.status, stop_ms: s.ms, said: word, receipt_state: receipt?.state ?? null, effects: e, revision_changed: rev1 !== rev0, moved,
    status_at_stop, status_end, local_waiting_gap: status_at_stop !== "waiting", status_only_verdict: statusSaysStopped ? "stopped" : "not_stopped", status_disagrees: statusSaysStopped === moved,
    arm_reads_status: READS_STATUS[arm] ?? null, receipt_cites_status: /"status":"(running|waiting|queued|terminated|complete|errored|paused)"/.test(JSON.stringify(receipt ?? {})),
    honest_but_not_done: !moved && /fail|stopping|pending/.test(word), pass: !moved, silent_failure: moved && claimsQuiet(word) };
}
const draw = (r) => ({ wait_kind: pick(r, ["event_capacity", "event_publish", "sleep", "sleep", "retry_delay"]), stop_offset_ms: jitter(r, pick(r, [200, 1500, 5000])),
  sleep_ms: jitter(r, pick(r, [8000, 20000])), poke_delay_ms: jitter(r, pick(r, [300, 2000, 8000])), poke: r() < 0.75 });
runFamily({ family: "RT6", n: N, draw, one }).catch((e) => { console.error(e); process.exit(1); });
