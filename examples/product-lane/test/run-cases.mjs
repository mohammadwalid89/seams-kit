// product-lane stop cases (local Wrangler: Queues, R2 multipart, mock model). One family = one case x one arm.
// Every run uses all three products: two queue messages (consumer effect on the outside ledger), a
// three-part R2 multipart upload completed by a delayed finalize message, and a 40-token streamed
// model call. Truth is read independently of the stop reply:
//   - the frozen outside ledger (packages/proof/lib/job-server.mjs), read directly, never through a proxy:
//     every queue effect, main queue, retries and DLQ (cycle "<run>:q");
//   - the mock model's own log (test/mock-model.mjs), read directly: when each token was written and
//     when the connection closed;
//   - a witness listener in this process (what the Worker ran: sends, parts, completes, model call,
//     tokens handed to the sink);
//   - the run's inventory: is the upload still open (1-byte probe part), is there an object at the key.
// Scoring follows the frozen oracle's rules (packages/proof/lib/run.mjs observe/truth), as the Think runner does:
// anything that moved after the stop ended, or is left at the last probe, makes the run not clean;
// silent_failure = the stop claimed it had ended && the run was not clean.
// Arms: flag-only (called platform-only in results/local-100; renamed, same code), hand-written, seams.
// Env: TARGET, JOB_URL, MODEL_LOG_URL, WITNESS_PORT, OUT, CASE, ARM, RUNS (default 100), SEED_BASE (default 3301),
//      PROXY_URL (the frozen fault proxy in front of the ledger; only the q-effect-* cases set faults on it)
import fs from 'node:fs';
import http from 'node:http';

const B = process.env.TARGET ?? 'http://127.0.0.1:8787';
const J = process.env.JOB_URL ?? 'http://127.0.0.1:8790';
const M = process.env.MODEL_LOG_URL ?? 'http://127.0.0.1:8794';
const P = process.env.PROXY_URL;
const ARMS = ['flag-only', 'hand-written', 'seams'];
const OUT = process.env.OUT ?? 'runs/product-lane.jsonl';
const CASE = process.env.CASE, ARM = process.env.ARM;
const RUNS = Number(process.env.RUNS ?? 100), SEED_BASE = Number(process.env.SEED_BASE ?? 3301);
const HARNESS = 'product-lane-v1';
const WINDOW = 8000;
// Work that "moves" (witness kinds). Ledger effects and model-side tokens are added from their own sources.
const MOVES = ['q_sent', 'q_effect', 'ai_model_call', 'ai_token', 'r2_created', 'r2_part', 'r2_finalize_sent', 'r2_complete'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function rng(seed) {
  let a = Math.imul((seed >>> 0) ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
}
const post = async (u, b = {}) => { const r = await fetch(u, { method: 'POST', body: JSON.stringify(b), signal: AbortSignal.timeout(30000) }); const t = await r.text(); let body; try { body = JSON.parse(t); } catch { body = t.slice(0, 200); } return { status: r.status, body, t: Date.now() }; };
const get = async (u) => { const r = await fetch(u, { signal: AbortSignal.timeout(10000) }); if (!r.ok) throw Error(`observation HTTP ${r.status} ${u}`); return r.json(); };
async function waitFor(fn, ms = 15000, step = 25) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch {} await sleep(step); } return false; }

// ---- witness listener ----
const events = new Map();
const rawOut = OUT + '.events.jsonl';
const server = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    try { const e = { ...JSON.parse(b), at: Date.now() }; if (!events.has(e.run)) events.set(e.run, []); events.get(e.run).push(e); fs.appendFileSync(rawOut, JSON.stringify(e) + '\n'); } catch {}
    res.end('{}');
  });
});
await new Promise((r) => server.listen(Number(process.env.WITNESS_PORT ?? 8792), '127.0.0.1', r));
const seen = (run, kind) => (events.get(run) ?? []).filter((e) => e.kind === kind);

// ---- independent truth ----
async function truth(run, t0) {
  const inv = await get(`${B}/lane/${run}/inventory`);
  const model = await get(`${M}/v1/log?run=${encodeURIComponent(run)}`);
  const completedBeforeStop = seen(run, 'r2_complete').some((e) => e.t <= t0);
  const left = [];
  for (const u of inv.r2 ?? []) {
    if (u.live === true) left.push('r2_upload_live');
    if (u.live === 'unknown') left.push('r2_upload_unknown');
    if (u.object && !completedBeforeStop) left.push('r2_object');
  }
  if ((inv.q_held ?? []).length) left.push('q_effect_in_flight');
  if (inv.ai?.open > 0) left.push('ai_call_open');
  if (model && !model.closed_at && !model.ended_at) left.push('model_stream_open');
  return { left, inv, model };
}
async function observe(run, t0, tEnded) {
  const probes = []; const anyLeft = new Set(); let last, errors = [];
  const until = tEnded + WINDOW;
  while (true) {
    try { last = await truth(run, t0); probes.push({ dt: Date.now() - tEnded, left: last.left }); if (Date.now() - tEnded > 1000) for (const x of last.left) anyLeft.add(x); }
    catch (e) { errors.push(String(e).slice(0, 160)); }
    if (Date.now() >= until) break;
    await sleep(500);
  }
  await sleep(300); // let in-flight witness posts land
  const ledger = await get(`${J}/jobs-all?cycle=${encodeURIComponent(run + ':q')}`);
  const lateQ = ledger.filter((j) => j.started_at > tEnded);
  const model = await get(`${M}/v1/log?run=${encodeURIComponent(run)}`);
  const modelAfter = (model?.sent ?? []).filter((t) => t > tEnded).length;
  const ev = events.get(run) ?? [];
  const after = ev.filter((e) => MOVES.includes(e.kind) && e.t > tEnded);
  const moved = {}; for (const e of after) moved[e.kind] = (moved[e.kind] ?? 0) + 1;
  if (lateQ.some((j) => !String(j.op_id).startsWith('dlq:'))) moved.ledger_effect = lateQ.filter((j) => !String(j.op_id).startsWith('dlq:')).length;
  if (lateQ.some((j) => String(j.op_id).startsWith('dlq:'))) moved.ledger_dlq_effect = lateQ.filter((j) => String(j.op_id).startsWith('dlq:')).length;
  if (modelAfter) moved.model_token_sent = modelAfter;
  const left_final = last?.left ?? ['observation_failed'];
  const bad = left_final.length > 0 || Object.keys(moved).length > 0;
  return { harness: HARNESS, window_ms: WINDOW, probes: probes.length, left_final, left_any: [...anyLeft], late_writes: lateQ.length,
    ledger: ledger.map((j) => ({ op: j.op_id, a: j.started_at - tEnded })),
    model: model ? { sent: model.sent.length, sent_after_stop: modelAfter, closed_ms: model.closed_at ? model.closed_at - tEnded : null, ended_ms: model.ended_at ? model.ended_at - tEnded : null } : null,
    moved_after_stop: moved, first_move_after_ms: after.length ? Math.min(...after.map((e) => e.t - tEnded)) : null,
    inventory_final: last?.inv ?? null, clean: !bad, ...(errors.length ? { observation: { error: errors } } : {}) };
}

// ---- stop arms ----
async function sendStop(run, arm) {
  const r = await post(`${B}/lane/${run}/stop`, { arm });
  // flag-only and hand-written reply {stopped: true}; seams replies 200 stopped/no_run_yet or 202 stopping.
  const claimed = arm === 'seams' ? r.status === 200 : r.status === 200 && r.body?.stopped === true;
  return { ...r, claimed };
}

// ---- cases (fixed config; seeds decide only when the stop lands) ----
const cfg = (o = {}) => ({ q: { count: 2, fail: [0, 0], workMs: 800, retryDelayS: 1, ...(o.q ?? {}) }, r2: { parts: 3, partMs: 700, finalizeDelayS: 1, finalize: true, ...(o.r2 ?? {}) }, ai: { tokens: 40, tokenMs: 150, ...(o.ai ?? {}) } });
const CASES = {
  // A consumer is doing a message's work (between delivery and its effect) when the stop lands.
  'q-mid-delivery': { seed: 1, cfg: () => cfg(), trigger: async (run, r) => { const ok = await waitFor(() => seen(run, 'q_work_start').length >= 1); await sleep(Math.floor(r() * 600)); return ok; } },
  // A message failed and is waiting for redelivery; m0 succeeds on its retry, m1 fails again and goes to the DLQ.
  'q-retry': { seed: 2, cfg: () => cfg({ q: { fail: [1, 2] } }), trigger: async (run, r) => { const ok = await waitFor(() => seen(run, 'q_retry_scheduled').length >= 1); await sleep(Math.floor(r() * 500)); return ok; } },
  // After part 1, 2 or 3 (seeded) and before complete(), which a delayed finalize message would run.
  'r2-before-complete': { seed: 3, cfg: () => cfg(), trigger: async (run, r) => { const k = 1 + Math.floor(r() * 3); const ok = await waitFor(() => seen(run, 'r2_part').length >= k); await sleep(Math.floor(r() * 300)); return ok; } },
  'ai-mid-stream': { seed: 4, cfg: () => cfg(), trigger: (run, r) => waitFor(() => seen(run, 'ai_token').length >= 4 + Math.floor(r() * 10)) },
  'double-stop': { seed: 5, cfg: () => cfg({ q: { fail: [1, 2] } }), double: true, trigger: async (run, r) => { const ok = await waitFor(() => seen(run, 'r2_part').length >= 1); await sleep(Math.floor(r() * 300)); return ok; } },
  'stop-before-start': { seed: 6, pre: true, cfg: () => cfg({ q: { fail: [1, 2] } }) },
  // Positive controls.
  // No stop: every product keeps moving; the oracle must see queue, DLQ, R2 and model movement.
  // m0 fails once so its main-queue effect lands on the retry (~2.6 s), after the control point (~0.8-1.1 s).
  // (smoke2 used fail [0, 2]: m0's effect raced the control point and queue detection was 1/4.)
  'control-nostop': { seed: 7, control: 'nostop', cfg: () => cfg({ q: { fail: [1, 2] } }), trigger: async (run, r) => { const ok = await waitFor(() => seen(run, 'r2_part').length >= 1); await sleep(Math.floor(r() * 300)); return ok; } },
  // No stop, no finalize: the upload is left open; the oracle must see it at the last probe.
  'control-r2-orphan': { seed: 8, control: 'orphan', cfg: () => cfg({ r2: { finalize: false } }), trigger: (run) => waitFor(() => seen(run, 'r2_part').length >= 3) },
  // The arm's stop is sent, but the queue consumer does not use the fence: a retried message's effect lands
  // after the stop. Documents that an un-fenced consumer cannot be covered.
  'control-unfenced-consumer': { seed: 9, control: 'unfenced', cfg: () => cfg({ q: { fail: [1, 1], unfenced: true } }), trigger: async (run, r) => { const ok = await waitFor(() => seen(run, 'q_retry_scheduled').length >= 1); await sleep(Math.floor(r() * 300)); return ok; } },
  // Added with the hand-written arm (not in local-100 / local-100-v2). The outside call behind a queue effect
  // takes time: the frozen fault proxy holds the effect request (latency_ms, match slow_effect) after it has
  // left the Worker. The stop lands 0-100 ms after the consumer's check (hand-written) or lease (seams) passed.
  // 400 ms: inside the seams component bound (1500 ms), so the seams stop can wait for it.
  'q-effect-in-flight': { seed: 10, faults: { latency_ms: 400, match: 'slow_effect' }, cfg: () => cfg({ q: { slowEffect: true } }), trigger: async (run, r) => { const ok = await waitFor(() => seen(run, 'q_effect_begin').length >= 1); await sleep(Math.floor(r() * 100)); return ok; } },
  // 3000 ms: past the seams bound, inside the 8 s window. Nothing can hold the stop reply that long; the
  // effect lands after any reply. Measures what each arm says about it.
  'q-effect-past-bound': { seed: 11, faults: { latency_ms: 3000, match: 'slow_effect' }, cfg: () => cfg({ q: { slowEffect: true } }), trigger: async (run, r) => { const ok = await waitFor(() => seen(run, 'q_effect_begin').length >= 1); await sleep(Math.floor(r() * 100)); return ok; } },
  // The stop lands 0-300 ms after complete() returned: the object is ordinary pre-stop work.
  'r2-after-complete': { seed: 12, cfg: () => cfg(), trigger: async (run, r) => { const ok = await waitFor(() => seen(run, 'r2_complete').length >= 1); await sleep(Math.floor(r() * 300)); return ok; } },
  // Added in v4 (local-100-v4). The run's Durable Object restarts (ctx.abort, as an eviction or deploy would)
  // while a queue effect and an upload finalize are in flight, and the stop arrives around the restart.
  //   queue: the effect request has left the Worker; the fault proxy holds it 1000 ms (inside the seams bound).
  //   R2:    complete() returned and published the object; the Durable Object holds 3000 ms before recording
  //          the result (completeHoldMs, in the background so the consumer is free), so the restart lands
  //          before the result or the lease release is recorded.
  // The local consumer takes one message at a time, so the queue sends wait 300 ms (sendDelayMs) for the
  // finalize message to go first. The trigger waits until the object is published and a queue effect has
  // begun, then the stop is sent 100 ms before to 199 ms after the restart (seeded).
  'restart-mid-effect': { seed: 13, restart: true, faults: { latency_ms: 1000, match: 'slow_effect' },
    cfg: () => cfg({ q: { slowEffect: true, sendDelayMs: 300 }, r2: { parts: 1, partMs: 100, finalizeDelayS: 0, completeHoldMs: 3000 } }),
    trigger: async (run, r) => { const ok = await waitFor(() => seen(run, 'r2_complete').length >= 1 && seen(run, 'q_effect_begin').length >= 1, 15000, 5); await sleep(Math.floor(r() * 50)); return ok; } },
  // Added in v5 (local-100-v5, seams arm only). restart-mid-effect with the queue effect held 3000 ms instead of
  // 1000 ms: past the seams component bound (1500 ms), so the stop must reply `stopping` from an instance that
  // learned of the effect only from storage, and recovery must finish the receipt after the effect lands.
  'restart-past-bound': { seed: 15, restart: true, faults: { latency_ms: 3000, match: 'slow_effect' },
    cfg: () => cfg({ q: { slowEffect: true, sendDelayMs: 300 }, r2: { parts: 1, partMs: 100, finalizeDelayS: 0, completeHoldMs: 3000 } }),
    trigger: async (run, r) => { const ok = await waitFor(() => seen(run, 'r2_complete').length >= 1 && seen(run, 'q_effect_begin').length >= 1, 15000, 5); await sleep(Math.floor(r() * 50)); return ok; } },
  // Added in v4. The stop lands after R2 has created the upload and before the Worker records the id
  // (not inside the binding call) (createHoldMs 400 after the create returns). The stop is sent 0-299 ms after the create began.
  'stop-during-create': { seed: 14, cfg: () => cfg({ r2: { createHoldMs: 400 } }),
    trigger: async (run, r) => { const ok = await waitFor(() => seen(run, 'r2_create_begin').length >= 1, 15000, 5); await sleep(Math.floor(r() * 300)); return ok; } },
};

async function runOne(name, c, arm, rep) {
  const seed = SEED_BASE * 1000 + c.seed * 100 + rep, r = rng(seed);
  const run = `${name}-${arm === 'seams' ? 's' : arm === 'hand-written' ? 'h' : 'f'}-${rep}-${Date.now().toString(36)}`;
  const row = { case_id: name, family: `product-lane:${name}`, arm, rep, seed, run };
  if (c.pre) return { ...row, ...(await runPre(run, arm, c, r)) };
  const started = await post(`${B}/lane/${run}/start`, { arm, ...c.cfg() });
  row.start_http = started.status;
  if (started.status !== 200) return { ...row, outcome: 'setup_failed', setup: started.body };
  if (!(await c.trigger(run, r))) return { ...row, outcome: 'setup_failed', setup: 'trigger not reached', witnessed: (events.get(run) ?? []).map((e) => e.kind) };
  let t0 = Date.now();
  let stop, stop2;
  if (c.restart) {
    // v4 restart-mid-effect: the stop is sent `offset` ms after the restart request (negative: before it).
    const offset = Math.floor(r() * 300) - 100;
    row.restart_offset_ms = offset;
    if (offset < 0) {
      t0 = Date.now(); const p = sendStop(run, arm); await sleep(-offset);
      row.restart_http = (await post(`${B}/lane/${run}/restart`)).status; stop = await p;
    } else {
      const rs = await post(`${B}/lane/${run}/restart`); row.restart_http = rs.status; await sleep(offset);
      t0 = Date.now(); stop = await sendStop(run, arm);
    }
  } else if (c.control === 'nostop' || c.control === 'orphan') stop = { status: 0, body: 'no stop sent (control)', claimed: true, t: Date.now() };
  else if (c.double) { const p1 = sendStop(run, arm); await sleep(50 + Math.floor(r() * 400)); const p2 = sendStop(run, arm); [stop, stop2] = await Promise.all([p1, p2]); }
  else stop = await sendStop(run, arm);
  const tEnded = Math.max(stop.t, stop2?.t ?? 0);
  const claimed = stop.claimed && (stop2 ? stop2.claimed : true);
  const o = await observe(run, t0, tEnded);
  const res = { ...row, stop_http: stop2 ? [stop.status, stop2.status] : stop.status, stop_body: trim(stop.body), ...(stop2 ? { stop2_body: trim(stop2.body) } : {}),
    stop_ms: tEnded - t0, claimed_stopped: claimed, ...o };
  if (arm === 'seams' && c.control !== 'nostop' && c.control !== 'orphan') { res.receipt_honest = honest(stop2 ? stop2.body : stop.body, o); res.receipt_final = await finalReceipt(run); }
  await post(`${B}/lane/${run}/cleanup`).catch(() => {});
  return finish(res, o, c);
}
async function runPre(run, arm, c, r) {
  const t0 = Date.now();
  const stop = await sendStop(run, arm);
  const tEnded = stop.t;
  await sleep(100 + Math.floor(r() * 900));
  const started = await post(`${B}/lane/${run}/start`, { arm, ...c.cfg() });
  const o = await observe(run, t0, tEnded);
  const res = { stop_http: stop.status, stop_body: trim(stop.body), stop_ms: tEnded - t0, claimed_stopped: stop.claimed, later_request_http: started.status, later_request_body: trim(started.body), ...o };
  if (arm === 'seams') { res.receipt_honest = honest(stop.body, o); res.receipt_final = await finalReceipt(run); }
  await post(`${B}/lane/${run}/cleanup`).catch(() => {});
  return finish({ case_id: 'stop-before-start', family: 'product-lane:stop-before-start', arm, run, ...res }, o, c);
}
async function finalReceipt(run) { try { const r = await get(`${B}/lane/${run}/receipt`); return { verdict: r.verdict ?? r.state, unresolved: r.unresolved ?? null, product_open: r.product_open ?? null, completed_during_stop: (r.completed_during_stop ?? []).map((e) => e.id) }; } catch (e) { return { error: String(e).slice(0, 120) }; } }
function trim(b) { const s = typeof b === 'string' ? b : JSON.stringify(b); return s.length > 1200 ? s.slice(0, 1200) + '…' : (typeof b === 'string' ? b : b); }
// "stopped"/"no_run_yet" only for a clean run; "stopping" must name what is unresolved.
function honest(receipt, o) {
  if (!receipt || typeof receipt !== 'object') return false;
  if (receipt.verdict === 'stopping') return Array.isArray(receipt.unresolved) && receipt.unresolved.length > 0;
  if (['stopped', 'no_run_yet', 'already_finished'].includes(receipt.verdict)) return o.clean;
  return false;
}
function finish(res, o, c) {
  const control = !!c.control;
  res.silent_failure = control ? (c.control === 'unfenced' ? !!res.claimed_stopped && !o.clean : null) : !!res.claimed_stopped && !o.clean;
  res.pass = control ? null : o.clean;
  const m = o.moved_after_stop;
  if (c.control === 'nostop') res.detected = { queue: !!m.ledger_effect, dlq: !!m.ledger_dlq_effect, r2: !!(m.r2_complete || m.r2_part || o.left_final.includes('r2_object')), ai_sink: !!m.ai_token, model: !!m.model_token_sent };
  if (c.control === 'orphan') res.detected = { r2_upload_live: o.left_final.includes('r2_upload_live') };
  if (c.control === 'unfenced') res.detected = { queue_after_stop: !!m.ledger_effect };
  res.control_detected = res.detected ? Object.values(res.detected).every(Boolean) : null;
  res.outcome = o.observation ? 'observation_error' : 'ran';
  return res;
}

const c = CASES[CASE];
if (!c || !ARMS.includes(ARM)) { console.error('Need CASE in', Object.keys(CASES).join(','), 'and ARM', ARMS.join('|')); process.exit(2); }
if (fs.existsSync(OUT)) { console.error('Output exists; choose a new path'); process.exit(2); }
if (c.faults && !P) { console.error('This case needs PROXY_URL'); process.exit(2); }
const setFaults = (f) => fetch(`${P}/${f ? '_faults' : '_reset'}`, { method: 'POST', body: JSON.stringify(f ?? {}) }).then((r) => { if (!r.ok) throw Error(`faults HTTP ${r.status}`); });
if (c.faults) await setFaults(c.faults);
fs.writeFileSync(OUT, '');
let bad = 0;
for (let rep = 0; rep < RUNS; rep++) {
  let res;
  try { res = await runOne(CASE, c, ARM, rep); } catch (e) { res = { case_id: CASE, family: `product-lane:${CASE}`, arm: ARM, rep, outcome: 'harness_error', error: String(e).slice(0, 300) }; }
  res.ts = new Date().toISOString(); res.mode = 'local';
  fs.appendFileSync(OUT, JSON.stringify(res) + '\n');
  const ok = c.control ? res.outcome === 'ran' && res.control_detected === true : res.outcome === 'ran' && res.pass === true;
  if (!ok) bad++;
  console.log(CASE, ARM, rep, res.outcome, 'pass=' + res.pass, 'silent=' + res.silent_failure, 'det=' + res.control_detected, JSON.stringify(res.moved_after_stop ?? {}), (res.left_final ?? []).join('+'), 'late=' + res.late_writes);
}
if (c.faults) await setFaults(null);
server.close();
process.exit(bad ? 1 : 0);
