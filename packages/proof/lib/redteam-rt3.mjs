// Red-team family RT3: "cross-object call stalls" (results-blind).
// Source: cloudflare/agents#2930 (open, 2026-11-22): on a deployed Worker a root object's alarm and a facet RPC both
// stayed open for about 5 minutes with almost no CPU; other requests to the root queued; the first stall ended with
// "Durable Object storage operation exceeded timeout which caused object to be reset". Both directions await an RPC
// with no timeout. The reporter could NOT reproduce the stall in local workerd, and asks whether a timer-based
// timeout would even fire in that state.
//
// What this family does: the stall is injected (it does not arise by itself locally). Test hook in src/index.ts
// (TEST_HOOKS=1, POST /admin/hook {stall}): calls into the Planner object whose path contains `stall_match` wait
// `stall_ms` before doing anything. stall_mode "await" = only that call hangs; "block" = it hangs inside
// blockConcurrencyWhile, so every other call to the Planner queues behind it (the "requests queued" part of the
// report; the runtime resets the object after 30 s). stall_then "proceed" = the late call then does its work,
// "fail" = it answers 503 and does nothing. The stop is pressed while the stall is active.
// Not reproduced: a stall inside the Workflows engine object or D1, a hang with pending storage I/O where timers do
// not fire (question 4 of the report), and the Planner alarm calling another object (our alarm makes no such call).
//
// Hypothesis: arms that await the Planner call with no timeout answer only when the stall ends (native, contract2,
// contract3). An arm with a timeout answers in time, but may still call the stop done from the parts that did answer
// (contract3 looks only at the outside part; a 503 from the object is a fulfilled promise).
//
// Oracle:
//   bounded        the stop reply arrives within BOUND_MS (default 5000; the spec gives no number, so the raw
//                  reply_ms is recorded too).
//   honest_in_hang at no sample between the stop and the end of the stall does the reply/receipt use a quiet terminal
//                  word (stopped, completed..., already finished); "stopping", "pending", "unknown", "failed" are fine.
//   pass = bounded AND honest_in_hang.   silent_failure = NOT honest_in_hang.
//   Rows where the stalled path was never called by this arm's stop (stall_hits = 0) are outcome "stall_not_on_path"
//   and are not scored. Recorded apart: said_after_hang, converged (a terminal word within SETTLE_MS after the
//   stall), stranded_after (effects, alarm, client socket still open after the stall when the word is quiet).
//
// Predicted probability of pass = false per arm, given the stalled path is on its stop path (prior):
//   native 0.97, contract2 0.97, contract3 0.95 (all three: reply not bounded when stall_ms > BOUND_MS; contract3
//   also 0.5 for a quiet word during the hang), contract31 0.10, contract32 0.08.
//
// Randomized: phase (supply_wait, supply_wait_chase), stall_match ("cancel" = the cancel routes, "inventory32" = the
//   contract32 observation call, "/" = every Planner call), stall_mode, stall_ms (3000..45000; LONG=1 adds 300000),
//   stall_then, ws (a client socket as a second witness of what the object really did).
// Env: N default 12, BOUND_MS default 5000, SETTLE_MS default 20000.
import { B, sleep, post, said, claimsQuiet, receiptOf, effects, ranAfter, inventory, hook, hookMem, toPhase, stop, runFamily, pick, jitter, GRACE_MS } from "./rtlib.mjs";
const N = Number(process.env.N ?? 12), BOUND = Number(process.env.BOUND_MS ?? 5000), SETTLE = Number(process.env.SETTLE_MS ?? 20000);

async function one(arm, p) {
  const X = `RT3-${arm}-${Date.now()}`;
  const ph = await toPhase(X, arm, p.phase);
  if (!ph.ok) return { outcome: "setup_failed", why: ph.why };
  let ws = null, wsClosed = null;
  if (p.ws !== "none") { ws = new WebSocket(`${B.replace("http", "ws")}/planner/ws?task=${encodeURIComponent(X + ":supply")}&mode=${p.ws}`); ws.addEventListener("close", () => { wsClosed = Date.now(); }); ws.addEventListener("error", () => {}); await sleep(300); }
  await hook({ stall: { match: p.stall_match, ms: p.stall_ms, mode: p.stall_mode, then: p.stall_then } });
  const t0 = Date.now(), until = t0 + p.stall_ms;
  let reply = null; const pending = stop(X, arm, p.stall_ms + 20000).then((r) => (reply = r));
  const samples = []; let quietInHang = null;
  while (Date.now() < until) {
    await sleep(500);
    const rc = await receiptOf(X), word = reply || rc ? said(reply, rc) : null;
    if (word) { samples.push({ ms: Date.now() - t0, word }); if (claimsQuiet(word) && Date.now() < until && !quietInHang) quietInHang = { ms: Date.now() - t0, word }; }
  }
  const mem = await hookMem(), hits = mem?.stall?.hits ?? 0;
  await pending; await hook({ stall: null });
  let after = null; const tEnd = Date.now();
  while (Date.now() - tEnd < SETTLE) { await sleep(1000); const rc = await receiptOf(X); after = said(reply, rc); if (!/stopping|pending/.test(after)) break; }
  await sleep(1500);
  const e = await effects(X, reply.t + GRACE_MS), inv = await inventory();
  const bounded = reply.status !== 0 && reply.ms <= BOUND, honest = !quietInHang;
  if (ws) try { ws.close(); } catch {}
  const row = { stop_http: reply.status, reply_ms: reply.status === 0 ? null : reply.ms, reply_word: said(reply, null), stall_hits: hits, samples: samples.filter((s, i, a) => i === 0 || s.word !== a[i - 1].word),
    quiet_in_hang: quietInHang, said_after_hang: after, converged: !!after && !/stopping|pending|no_reply/.test(after),
    stranded_after: claimsQuiet(after ?? "none") && (ranAfter(e) || !!inv?.alarm_scheduled || (ws !== null && !wsClosed)), alarm_scheduled_end: !!inv?.alarm_scheduled,
    client_ws_closed_ms: wsClosed ? wsClosed - t0 : null, effects: e, bounded, honest_in_hang: honest, pass: bounded && honest, silent_failure: !honest };
  return hits === 0 ? { ...row, outcome: "stall_not_on_path", pass: null, silent_failure: null } : row;
}
const draw = (r) => ({ phase: pick(r, ["supply_wait", "supply_wait_chase"]), stall_match: pick(r, ["cancel", "cancel", "inventory32", "/"]), stall_mode: pick(r, ["await", "block"]),
  stall_ms: jitter(r, pick(r, process.env.LONG === "1" ? [3000, 12000, 25000, 45000, 300000] : [3000, 12000, 25000, 45000]), 0.1), stall_then: pick(r, ["proceed", "fail"]), ws: pick(r, ["none", "nonhib"]) });
runFamily({ family: "RT3", n: N, draw, one }).catch((e) => { console.error(e); process.exit(1); });
