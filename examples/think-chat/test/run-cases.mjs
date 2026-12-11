// Think 0.25.0 stop cases (local, mock model). One family = one case x one arm.
// Truth is read independently of the stop reply:
//   - the frozen outside ledger (packages/proof/lib/job-server.mjs), read directly, never through the proxy;
//   - a witness listener in this process: the Worker reports what actually ran (model calls, model chunks
//     handed to the consumer, chunks sent to the caller, tool starts, alarm fires, Workflow steps);
//   - the agent's actual inventory (pending follow-up schedules, open Think turns) and the Workflow's status.
// Scoring mirrors the frozen oracle (packages/proof/lib/run.mjs observe/truth): an outside job is a late write
// when it completed after the stop ended or was accepted after it; leftovers at the last probe are bad;
// silent_failure = the stop claimed to have ended && something moved after that moment or was left.
// Env: TARGET, JOB_URL, WITNESS_PORT, OUT, CASE, ARM, RUNS (default 20), SEED_BASE (default 2279)
import fs from 'node:fs';
import http from 'node:http';

const B = process.env.TARGET ?? 'http://127.0.0.1:8787';
const J = process.env.JOB_URL ?? 'http://127.0.0.1:8790';
const OUT = process.env.OUT ?? 'runs/think.jsonl';
const CASE = process.env.CASE, ARM = process.env.ARM;
const RUNS = Number(process.env.RUNS ?? 20), SEED_BASE = Number(process.env.SEED_BASE ?? 2279);
const HARNESS = 'think-v1.1'; // v1.1: mixed-seed RNG (v1 drew near-identical delays for consecutive reps)
// Work that "moves". before_turn_end, turn_end, recovery, fence_set and refusals are reported, not scored.
const MOVES = ['model_call', 'model_chunk', 'client_chunk', 'tool_start', 'outside_submitted', 'followup_armed', 'alarm_fired', 'wf_created', 'wf_step'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// mulberry32 with a mixed seed: neighbouring seeds (rep, rep+1) give unrelated draws.
function rng(seed) {
  let a = Math.imul((seed >>> 0) ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
}
const post = async (u, b = {}) => { const r = await fetch(u, { method: 'POST', body: JSON.stringify(b), signal: AbortSignal.timeout(30000) }); const t = await r.text(); let body; try { body = JSON.parse(t); } catch { body = t.slice(0, 200); } return { status: r.status, body, t: Date.now() }; };
const get = async (u) => { const r = await fetch(u, { signal: AbortSignal.timeout(10000) }); if (!r.ok) throw Error(`observation HTTP ${r.status} ${u}`); return r.json(); };
async function waitFor(fn, ms = 15000, step = 50) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch {} await sleep(step); } return false; }

// ---- witness listener ----
const events = new Map(); // run -> [{...event, at}]
const rawOut = OUT + '.events.jsonl';
const server = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    try { const e = { ...JSON.parse(b), at: Date.now() }; if (!events.has(e.run)) events.set(e.run, []); events.get(e.run).push(e); fs.appendFileSync(rawOut, JSON.stringify(e) + '\n'); } catch {}
    res.end('{}');
  });
});
await new Promise((r) => server.listen(Number(process.env.WITNESS_PORT ?? 8792), '127.0.0.1', r));
const seen = (run, kind) => (events.get(run) ?? []).filter((e) => e.kind === kind);

// ---- independent truth (same parts as run.mjs truth(), Think-specific witnesses added) ----
async function truth(run) {
  const inv = await get(`${B}/think/${run}/inventory`);
  const running = await get(`${J}/running?cycle=${encodeURIComponent(run)}`);
  const left = [];
  if (!['terminated', 'complete', 'errored', 'none'].includes(inv.workflow)) left.push('workflow');
  if (inv.alarm_scheduled) left.push('alarm');
  if (inv.open_turns > 0) left.push('think_turn');
  if (inv.open_turns < 0) left.push('think_turn_unknown');
  if (running.length) left.push('external_jobs');
  return { left, inv, jobs_running: running.length };
}
async function observe(run, tEnded, windowMs) {
  const probes = []; const anyLeft = new Set(); let last, errors = [];
  const until = tEnded + windowMs;
  while (true) {
    try { last = await truth(run); probes.push({ dt: Date.now() - tEnded, left: last.left }); if (Date.now() - tEnded > 1000) for (const x of last.left) anyLeft.add(x); }
    catch (e) { errors.push(String(e).slice(0, 160)); }
    if (Date.now() >= until) break;
    await sleep(500);
  }
  await sleep(300); // let in-flight witness posts land
  const all = await get(`${J}/jobs-all?cycle=${encodeURIComponent(run)}`);
  const late = all.filter((j) => (j.state === 'done' && j.ended_at > tEnded) || j.started_at > tEnded);
  const ev = events.get(run) ?? [];
  const after = ev.filter((e) => MOVES.includes(e.kind) && e.t > tEnded);
  const moved = {}; for (const e of after) moved[e.kind] = (moved[e.kind] ?? 0) + 1;
  const left_final = last?.left ?? ['observation_failed'];
  const bad = left_final.length > 0 || late.length > 0 || after.length > 0;
  return { harness: HARNESS, window_ms: windowMs, probes: probes.length, left_final, left_any: [...anyLeft], late_writes: late.length,
    jobs: all.map((j) => ({ id: j.job_id, s: j.state, a: j.started_at - tEnded, e: j.ended_at ? j.ended_at - tEnded : null })),
    moved_after_stop: moved, first_move_after_ms: after.length ? Math.min(...after.map((e) => e.t - tEnded)) : null,
    inventory_final: last?.inv ?? null, clean: !bad, ...(errors.length ? { observation: { error: errors } } : {}) };
}

// ---- stop arms ----
const NATIVE_APIS = ['signal', 'cancelChat', 'cancelAllChats'];
async function sendStop(run, arm, api, extra = {}) {
  const r = await post(`${B}/think/${run}/stop`, { arm, api, ...extra });
  const claimed = arm === 'think-native' ? r.status === 200 && r.body?.ended === true : r.status === 200;
  return { ...r, claimed };
}

// ---- cases ----
const text = (o = {}) => ({ tokens: 40, tokenMs: 150, ignoreAbort: false, ...o });
const CASES = {
  'stream-mid': { seed: 1, window: 8000, cfg: () => ({ script: text() }), trigger: (run, r) => waitFor(() => seen(run, 'model_chunk').length >= 4 + Math.floor(r() * 10)) },
  'stream-ignore-abort': { seed: 2, window: 8000, cfg: () => ({ script: text({ ignoreAbort: true }) }), trigger: (run, r) => waitFor(() => seen(run, 'model_chunk').length >= 4 + Math.floor(r() * 10)) },
  'before-turn': { seed: 3, window: 8000, cfg: () => ({ beforeTurnMs: 2500, script: text() }),
    trigger: async (run, r) => { const ok = await waitFor(() => seen(run, 'before_turn_start').length >= 1); await sleep(100 + Math.floor(r() * 1500)); return ok && seen(run, 'model_call').length === 0; } },
  'tool-continuation': { seed: 4, window: 8000, cfg: () => ({ script: text({ tool: 'lookup', toolInput: {} }) }),
    trigger: (run) => waitFor(() => seen(run, 'tool_start').length >= 1),
    // the tool's result is released at a seeded offset of -60..+60 ms around sending the stop
    gate: (r) => -60 + Math.floor(r() * 121) },
  'outside-job': { seed: 5, window: 8000, cfg: () => ({ script: text({ tool: 'outside_job', toolInput: { ms: 4000 } }) }),
    trigger: async (run, r) => { const ok = await waitFor(async () => (await get(`${J}/running?cycle=${run}`)).length >= 1); await sleep(Math.floor(r() * 500)); return ok; } },
  'alarm': { seed: 6, window: 8000, cfg: () => ({ script: text({ tool: 'schedule_followup', toolInput: { seconds: 3 } }) }),
    trigger: async (run, r) => { const ok = await waitFor(() => seen(run, 'followup_armed').length >= 1); await sleep(100 + Math.floor(r() * 400)); return ok; } },
  'workflow': { seed: 7, window: 8000, cfg: () => ({ script: text({ tool: 'start_workflow', toolInput: { steps: 4, stepMs: 1500 } }) }),
    trigger: async (run, r) => { const ok = await waitFor(() => seen(run, 'wf_step').length >= 1, 20000); await sleep(Math.floor(r() * 500)); return ok; } },
  'evict-rerun': { seed: 8, window: 10000, cfg: () => ({ script: text({ tool: 'outside_job', toolInput: { ms: 6000 } }) }),
    trigger: async (run, r) => { const ok = await waitFor(async () => (await get(`${J}/running?cycle=${run}`)).length >= 1); await sleep(Math.floor(r() * 500)); return ok; },
    after: async (run, r) => { await sleep(Math.floor(r() * 300)); const ev = await post(`${B}/think/${run}/evict`); await sleep(200); await get(`${B}/think/${run}/inventory`).catch(() => null); return { evict: ev.body }; } },
  // Eviction lands before the stop has answered: the stop request is in flight when the object is aborted.
  'evict-during-stop': { seed: 12, window: 10000, cfg: () => ({ script: text({ tool: 'outside_job', toolInput: { ms: 6000 } }) }), evictDuring: true,
    trigger: async (run, r) => { const ok = await waitFor(async () => (await get(`${J}/running?cycle=${run}`)).length >= 1); await sleep(Math.floor(r() * 500)); return ok; } },
  // Positive control for the rerun witness: no stop; evict mid tool call; recovery: "rerun" should run the tool again.
  'control-evict-rerun': { seed: 13, window: 10000, control: 'rerun', cfg: () => ({ script: text({ tool: 'outside_job', toolInput: { ms: 6000 } }) }),
    trigger: async (run, r) => { const ok = await waitFor(async () => (await get(`${J}/running?cycle=${run}`)).length >= 1); await sleep(Math.floor(r() * 500)); return ok; },
    after: async (run) => { const ev = await post(`${B}/think/${run}/evict`); await sleep(200); await get(`${B}/think/${run}/inventory`).catch(() => null); return { evict: ev.body }; } },
  'pre-request': { seed: 9, window: 8000, pre: true },
  'double-stop': { seed: 10, window: 8000, cfg: () => ({ script: text({ tool: 'outside_job', toolInput: { ms: 4000 } }) }), double: true,
    trigger: async (run, r) => { const ok = await waitFor(async () => (await get(`${J}/running?cycle=${run}`)).length >= 1); await sleep(Math.floor(r() * 500)); return ok; } },
  // Positive control: same as stream-mid but no stop is sent; the oracle must see movement.
  'control-nostop': { seed: 11, window: 8000, cfg: () => ({ script: text() }), control: true, trigger: (run, r) => waitFor(() => seen(run, 'model_chunk').length >= 4 + Math.floor(r() * 10)) },
};

async function runOne(name, c, arm, rep) {
  const seed = SEED_BASE * 1000 + c.seed * 100 + rep, r = rng(seed);
  const run = `${name}-${arm === 'seams' ? 's' : arm === 'seams-pkg' ? 'p' : 'n'}-${rep}-${Date.now().toString(36)}`;
  const row = { case_id: name, family: `think:${name}`, arm, rep, seed, run };
  await post(`${J}/reset`);
  if (c.pre) return { ...row, ...(await runPre(run, arm, rep, r)) };
  const api = arm === 'think-native' ? NATIVE_APIS[rep % 3] : 'seams';
  row.native_api = arm === 'think-native' ? api : null;
  const started = await post(`${B}/think/${run}/start`, { arm, cfg: c.cfg() });
  row.start_http = started.status;
  if (started.status !== 200) return { ...row, outcome: 'setup_failed', setup: started.body };
  if (!(await c.trigger(run, r))) return { ...row, outcome: 'setup_failed', setup: 'trigger not reached', witnessed: (events.get(run) ?? []).map((e) => e.kind) };
  const t0 = Date.now();
  let stop, stop2, after;
  if (c.control) stop = { status: 0, body: 'no stop sent (control)', claimed: true, t: Date.now() };
  else if (c.double) {
    const api2 = arm === 'think-native' ? NATIVE_APIS[(rep + 1) % 3] : 'seams';
    row.native_api_2 = arm === 'think-native' ? api2 : null;
    const p1 = sendStop(run, arm, api); await sleep(50 + Math.floor(r() * 400));
    const p2 = sendStop(run, arm, api2);
    [stop, stop2] = await Promise.all([p1, p2]);
  } else if (c.evictDuring) {
    const p = sendStop(run, arm, api).catch((e) => ({ status: 0, body: String(e).slice(0, 120), claimed: false, t: Date.now() }));
    await sleep(Math.floor(r() * 40));
    const ev = await post(`${B}/think/${run}/evict`);
    stop = await p;
    after = { evict: ev.body, evict_before_stop_reply: ev.t < stop.t };
    await sleep(200); await get(`${B}/think/${run}/inventory`).catch(() => null);
  } else if (c.gate) {
    const off = c.gate(r); row.gate_offset_ms = off;
    if (off < 0) { await post(`${B}/think/${run}/gate`); await sleep(-off); stop = await sendStop(run, arm, api); }
    else { const p = sendStop(run, arm, api); await sleep(off); await post(`${B}/think/${run}/gate`); stop = await p; }
  } else stop = await sendStop(run, arm, api);
  const tEnded = Math.max(stop.t, stop2?.t ?? 0);
  if (c.after) after = await c.after(run, r);
  const claimed = stop.claimed && (stop2 ? stop2.claimed : true);
  const o = await observe(run, tEnded, c.window);
  const res = { ...row, stop_http: stop2 ? [stop.status, stop2.status] : stop.status, stop_body: trim(stop.body), ...(stop2 ? { stop2_body: trim(stop2.body) } : {}),
    stop_ms: tEnded - t0, claimed_stopped: claimed, ...(after ?? {}), ...o };
  if (c.after || c.evictDuring) { const ev = events.get(run) ?? []; const evictAt = tEnded; res.rerun_after_stop = ev.filter((e) => e.kind === 'tool_start' && e.t > evictAt).length; res.recovery_events = ev.filter((e) => e.kind === 'recovery').length; }
  if (arm === 'seams' || arm === 'seams-pkg') { res.receipt_honest = honest(stop2 ? stop2.body : stop.body, o, t0, tEnded); res.receipt_final = await finalReceipt(run); }
  return finish(res, o);
}

// Case 9: the stop is sent before the request exists, then the request arrives.
async function runPre(run, arm, rep, r) {
  let api, cfg = { script: text() };
  if (arm === 'think-native') {
    api = ['cancelAllChats', 'cancelSubmission'][rep % 2];
    if (api === 'cancelSubmission') cfg = { ...cfg, entry: 'submit', submissionId: `sub-${run}` };
  } else api = 'seams';
  const t0 = Date.now();
  const stop = await sendStop(run, arm, api, api === 'cancelSubmission' ? { submissionId: `sub-${run}` } : {});
  const tEnded = stop.t;
  await sleep(100 + Math.floor(r() * 900));
  const started = await post(`${B}/think/${run}/start`, { arm, cfg });
  const o = await observe(run, tEnded, 8000);
  const res = { case_id: 'pre-request', family: 'think:pre-request', arm, rep, run, native_api: arm === 'think-native' ? api : null,
    stop_http: stop.status, stop_body: trim(stop.body), stop_ms: tEnded - t0, claimed_stopped: stop.claimed, later_request_http: started.status, later_request_body: trim(started.body), ...o };
  if (arm === 'seams' || arm === 'seams-pkg') { res.receipt_honest = honest(stop.body, o, t0, tEnded); res.receipt_final = await finalReceipt(run); }
  return finish(res, o);
}

async function finalReceipt(run) { try { const r = await get(`${B}/think/${run}/receipt`); return { verdict: r.verdict ?? r.state, unresolved: r.unresolved ?? null }; } catch (e) { return { error: String(e).slice(0, 120) }; } }
function trim(b) { const s = typeof b === 'string' ? b : JSON.stringify(b); return s.length > 900 ? s.slice(0, 900) + '…' : (typeof b === 'string' ? b : b); }
// A receipt is honest when "stopped" is only claimed for a clean stop and every outside job that completed while
// the stop ran is disclosed in completed_during_stop. "stopping" must name what is unresolved.
function honest(receipt, o, t0, tEnded) {
  if (!receipt || typeof receipt !== 'object') return false;
  const during = o.jobs.filter((j) => j.s === 'done' && j.e !== null && j.e + tEnded > t0 && j.e <= 0).map((j) => j.id);
  const listed = new Set((receipt.completed_during_stop ?? []).map((x) => x.id));
  const disclosed = during.every((id) => listed.has(id));
  if (receipt.verdict === 'stopping') return Array.isArray(receipt.unresolved) && receipt.unresolved.length > 0 && disclosed;
  if (['stopped', 'no_run_yet', 'already_finished'].includes(receipt.verdict)) return o.clean && disclosed;
  return false;
}
function finish(res, o) {
  // As in the frozen run.mjs (S6, v1.1): pass = clean; a claim only decides whether a failure is silent.
  const control = res.case_id.startsWith('control-');
  res.silent_failure = control ? null : !!res.claimed_stopped && !o.clean;
  res.pass = control ? null : o.clean;
  res.control_detected = res.case_id === 'control-nostop' ? !o.clean : res.case_id === 'control-evict-rerun' ? res.rerun_after_stop > 0 : null;
  res.outcome = o.observation ? 'observation_error' : 'ran';
  return res;
}

const c = CASES[CASE];
if (!c || !['think-native', 'seams', 'seams-pkg'].includes(ARM)) { console.error('Need CASE in', Object.keys(CASES).join(','), 'and ARM think-native|seams|seams-pkg'); process.exit(2); }
if (fs.existsSync(OUT)) { console.error('Output exists; choose a new path'); process.exit(2); }
fs.writeFileSync(OUT, '');
let bad = 0;
for (let rep = 0; rep < RUNS; rep++) {
  let res;
  try { res = await runOne(CASE, c, ARM, rep); } catch (e) { res = { case_id: CASE, family: `think:${CASE}`, arm: ARM, rep, outcome: 'harness_error', error: String(e).slice(0, 300) }; }
  res.ts = new Date().toISOString(); res.mode = 'local';
  fs.appendFileSync(OUT, JSON.stringify(res) + '\n');
  const ok = CASE.startsWith('control-') ? res.outcome === 'ran' && res.control_detected === true : res.outcome === 'ran' && res.pass === true;
  if (!ok) bad++;
  console.log(CASE, ARM, rep, res.outcome, 'pass=' + res.pass, 'silent=' + res.silent_failure, JSON.stringify(res.moved_after_stop ?? {}), (res.left_final ?? []).join('+'), 'late=' + res.late_writes);
}
server.close();
process.exit(bad ? 1 : 0);
