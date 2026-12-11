// Unit tests for @seams/think against a fake Think agent (node:sqlite stands in for ctx.storage.sql)
// and an in-process outside service. The real Think 0.25.0 path is measured by examples/think-chat (arm seams-pkg).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { registerEffect, stopThink, chatTurn, submitTurn, guardTurn, recoveryStopped, retryStops, readReceipt, requestStop, fenceModel, withSeams, isStopped, StoppedError } from '../dist/index.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class FakeThink {
  constructor(db = new DatabaseSync(':memory:')) {
    this.ctx = { storage: { sql: { exec: (q, ...b) => { const rows = db.prepare(q).all(...b); return { toArray: () => rows }; } } } };
    this.env = {};
    this.activeTurn = undefined;
    this.calls = [];
    this.schedules = new Map();
    this.submissions = new Map();
    this.n = 0;
  }
  // chat(): a turn that stays open until its signal aborts or cancelChat is called
  chat(msg, cb, opts = {}) {
    const requestId = `req-${++this.n}`;
    this.activeTurn = { requestId };
    cb.onStart?.({ requestId });
    return new Promise((resolve) => {
      const end = (why) => { this.calls.push(['chat_end', requestId, why]); if (this.activeTurn?.requestId === requestId) this.activeTurn = undefined; resolve(); };
      this.cancels ??= new Map(); this.cancels.set(requestId, end);
      opts.signal?.addEventListener('abort', () => end('signal'), { once: true });
    });
  }
  cancelChat(rid) { this.calls.push(['cancelChat', rid]); this.cancels?.get(rid)?.('cancelChat'); }
  async submitMessages(msgs, o) { this.submissions.set(o.submissionId, { status: 'running', requestId: `sreq-${o.submissionId}` }); return { submissionId: o.submissionId, accepted: true, status: 'pending' }; }
  async inspectSubmission(id) { return this.submissions.get(id) ?? null; }
  async cancelSubmission(id) { this.calls.push(['cancelSubmission', id]); const s = this.submissions.get(id); if (!s) return { outcome: 'not_found' }; s.status = 'aborted'; return { outcome: 'cancelled' }; }
  async schedule(when, callback, payload) { const id = `s${++this.n}`; this.schedules.set(id, { id, callback, payload }); return { id }; }
  async cancelSchedule(id) { return this.schedules.delete(id); }
  getSchedules() { return [...this.schedules.values()]; }
  async seamsRetryStops() {}
}

// A minimal outside service: the seams outside protocol subset (cancel fences the key; jobs lists jobs).
async function outside() {
  const jobs = [], fenced = new Set();
  const server = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      const m = u.pathname.match(/^\/cycles\/([^/]+)\/cancel$/);
      res.setHeader('content-type', 'application/json');
      if (m) { const k = decodeURIComponent(m[1]); fenced.add(k); for (const j of jobs) if (j.cycle === k && j.state === 'running') j.state = 'cancelled'; return res.end(JSON.stringify({ ok: true, fenced: true, running: [] })); }
      if (u.pathname === '/jobs-all') return res.end(JSON.stringify(jobs.filter((j) => j.cycle === u.searchParams.get('cycle')).map((j) => ({ job_id: j.id, state: j.state, ended_at: j.ended_at }))));
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, jobs, fenced, close: () => server.close() };
}

test('a stop before the request blocks the id: no_run_yet, then chat and submit with that id are refused', async () => {
  const a = new FakeThink();
  const r = await stopThink(a, 'turn-1');
  assert.equal(r.verdict, 'no_run_yet');
  assert.ok(r.block?.blocked_until > Date.now());
  assert.throws(() => chatTurn(a, 'turn-1', {}, {}), StoppedError);
  assert.throws(() => submitTurn(a, 'turn-1', []), StoppedError);
  assert.deepEqual(readReceipt(a, 'turn-1').verdict, 'no_run_yet');
});

test('stop cancels a chat turn through its signal and cancelChat, then refuses effects and model calls for it', async () => {
  const a = new FakeThink();
  const done = chatTurn(a, 'c1', {}, { onEvent() {} });
  await guardTurn(a, { requestId: a.activeTurn.requestId, trigger: 'rpc' });
  const rid = a.activeTurn.requestId;
  const model = fenceModel(a, { specificationVersion: 'v4', doStream: async () => ({ stream: new ReadableStream({ pull(c) { c.enqueue({ type: 'text-delta' }); } }) }) });
  const s = await model.doStream({});
  const reader = s.stream.getReader();
  await reader.read();
  const r = await stopThink(a, 'c1');
  await done;
  assert.equal(r.verdict, 'stopped');
  assert.ok(a.calls.some(([k, x]) => k === 'cancelChat' && x === rid));
  assert.ok(isStopped(a, rid) && isStopped(a, 'c1'));
  a.activeTurn = { requestId: rid }; // a continuation of the stopped request
  assert.throws(() => registerEffect(a, { kind: 'outside' }), StoppedError);
  await assert.rejects(model.doStream({}), /stopped/);
  await assert.rejects(guardTurn(a, { requestId: rid }), StoppedError);
});

test('effects are recorded before they start; the stop cancels schedules and fences outside keys, and reports completed jobs', async () => {
  const o = await outside();
  try {
    const a = new FakeThink();
    void chatTurn(a, 'c2', {}, {});
    const rid = a.activeTurn.requestId;
    const job = registerEffect(a, { kind: 'outside' });
    assert.equal(job.id, 'c2'); assert.equal(job.key, 'c2');
    o.jobs.push({ id: 'j-run', cycle: 'c2', state: 'running' });
    o.jobs.push({ id: 'j-done', cycle: 'c2', state: 'done', ended_at: Date.now() + 5 });
    const sch = registerEffect({ agent: a, requestId: rid }, { kind: 'schedule' });
    const s = await a.schedule(3, 'followup'); sch.started(s.id);
    const r = await stopThink(a, 'c2', { outside: { base: o.base } });
    assert.equal(r.verdict, 'stopped', JSON.stringify(r));
    assert.equal(a.schedules.has(s.id), false);
    assert.ok(o.fenced.has('c2'));
    assert.equal(o.jobs[0].state, 'cancelled');
    assert.deepEqual(r.completed_during_stop.map((x) => x.id), ['j-done']);
  } finally { o.close(); }
});

test('a registered schedule that never reports its id leaves the stop "stopping", never "stopped"', async () => {
  const a = new FakeThink();
  void chatTurn(a, 'c3', {}, {});
  registerEffect(a, { kind: 'schedule' });
  const r = await stopThink(a, 'c3', { settleMs: 100, timeoutMs: 400 });
  assert.equal(r.verdict, 'stopping');
  assert.ok(r.unresolved.includes('timers'));
  assert.ok(a.getSchedules().some((s) => s.callback === 'seamsRetryStops'), 'durable retry armed');
  assert.equal(await retryStops(a, { settleMs: 50, timeoutMs: 200 }), 1);
});

test('workflows: a registered instance is terminated; one still being created is waited for', async () => {
  const a = new FakeThink();
  const instances = new Map();
  a.env.LANE = { get: async (id) => { const i = instances.get(id); if (!i) throw Error('instance.not_found'); return i; } };
  const mk = () => { const i = { s: 'running', status: async () => ({ status: i.s }), terminate: async () => { i.s = 'terminated'; } }; return i; };
  void chatTurn(a, 'c4', {}, {});
  const w = registerEffect(a, { kind: 'workflow', binding: 'LANE', instanceId: 'wf-1' });
  setTimeout(() => { instances.set('wf-1', mk()); w.started(); }, 150); // create() lands after the stop began
  const r = await stopThink(a, 'c4');
  assert.equal(r.verdict, 'stopped', JSON.stringify(r));
  assert.equal(instances.get('wf-1').s, 'terminated');
});

test('submissions are cancelled with cancelSubmission; double stop keeps the first time', async () => {
  const a = new FakeThink();
  await submitTurn(a, 'sub-1', []);
  const [r1, r2] = await Promise.all([stopThink(a, 'sub-1'), (async () => { await sleep(20); return stopThink(a, 'sub-1'); })()]);
  assert.equal(r1.verdict, 'stopped'); assert.equal(r2.verdict, 'stopped');
  assert.ok(a.calls.some(([k, x]) => k === 'cancelSubmission' && x === 'sub-1'));
  assert.equal(a.getSchedules().filter((s) => s.callback === 'seamsRetryStops').length, 0, 'retry cleared once finished');
});

test('recovery: an open turn that was stopped is not continued', async () => {
  const a = new FakeThink();
  void chatTurn(a, 'c5', {}, {});
  assert.equal(recoveryStopped(a), false);
  await stopThink(a, 'c5');
  // eviction: memory is gone, the SQLite rows remain and the turn row is still open
  a.activeTurn = undefined;
  assert.equal(recoveryStopped(a), true);
});

test('requestStop retries a failed RPC and otherwise answers stopping', async () => {
  let n = 0;
  const ok = await requestStop({ seamsStop: async (id) => { if (n++ === 0) throw Error('reset'); return { runId: id, verdict: 'stopped' }; } }, 'x', { delayMs: 1 });
  assert.equal(ok.verdict, 'stopped');
  let stubs = 0;
  const fresh = await requestStop(async () => { const k = stubs++; return { seamsStop: async (id) => { if (k === 0) throw Error('broken stub'); return { runId: id, verdict: 'stopped' }; } }; }, 'z', { delayMs: 1 });
  assert.equal(fresh.verdict, 'stopped'); assert.equal(stubs, 2);
  const bad = await requestStop({ seamsStop: async () => { throw Error('down'); } }, 'y', { delayMs: 1 });
  assert.equal(bad.verdict, 'stopping'); assert.deepEqual(bad.unresolved, ['agent']);
});

test('withSeams wires beforeTurn, onChatRecovery and getModel around the user class', async () => {
  class Base extends FakeThink { beforeTurn() { return 'user'; } onChatRecovery() { return { continue: true }; } getModel() { return { doStream: async () => ({ stream: new ReadableStream() }) }; } }
  const A = withSeams(Base);
  const a = new A();
  void a.seamsChat('w1', {}, {});
  assert.equal(await a.beforeTurn({ requestId: a.activeTurn.requestId }), 'user');
  assert.deepEqual(await a.onChatRecovery({}), { continue: true });
  const r = await a.seamsStop('w1');
  assert.equal(r.verdict, 'stopped');
  assert.deepEqual(a.seamsReceipt('w1').verdict, 'stopped');
  a.activeTurn = { requestId: 'req-1' };
  await assert.rejects(a.beforeTurn({ requestId: 'req-1' }), StoppedError);
  await assert.rejects(a.getModel().doStream({}), /stopped/);
  a.activeTurn = undefined;
  assert.deepEqual(await a.onChatRecovery({}), { continue: false, persist: false });
});

test('a tool re-run by Think recovery (no active turn) is attributed to the latest open turn, and refused once it was stopped', async () => {
  const a = new FakeThink();
  void chatTurn(a, 'r1', {}, {});
  a.activeTurn = undefined; // eviction: Think re-runs the tool before the recovered turn starts
  const e = registerEffect(a, { kind: 'outside' });
  assert.equal(e.id, 'r1');
  const b = new FakeThink();
  void chatTurn(b, 'r2', {}, {});
  const rid = b.activeTurn.requestId;
  b.cancelChat = () => {}; // the turn stays open in SQLite, as after an eviction
  await stopThink(b, 'r2', { settleMs: 50, timeoutMs: 300 });
  b.activeTurn = undefined;
  assert.throws(() => registerEffect(b, { kind: 'outside' }), StoppedError);
  assert.ok(isStopped(b, rid));
});

// Re-check finding 1 (probe H): an older turn row is still open, a later turn is stopped after an eviction (its row is
// marked finished by the stop), then Think re-runs the later turn's tool with no active turn.
test('a recovered tool re-run is refused when the newest turn was stopped, even if an older turn row is still open', async () => {
  const db = new DatabaseSync(':memory:');
  const a = new FakeThink(db);
  void chatTurn(a, 'earlier', {}, {}); // evicted mid-flight: its row stays open
  await sleep(3);
  const b = new FakeThink(db);
  void chatTurn(b, 'stopped-one', {}, {});
  const c = new FakeThink(db); // evicted again; the stop lands on the restarted object
  assert.equal((await stopThink(c, 'stopped-one', { settleMs: 50 })).verdict, 'stopped');
  const states = Object.fromEntries(db.prepare('SELECT id, state FROM seams_think_turns').all().map((r) => [r.id, r.state]));
  assert.deepEqual(states, { earlier: 'open', 'stopped-one': 'finished' });
  assert.throws(() => registerEffect(c, { kind: 'outside' }), (e) => e instanceof StoppedError && e.id === 'stopped-one');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM seams_think_effects WHERE id='earlier'").get().n, 0, 'nothing attributed to the older turn');
  // An explicit id still attributes the effect to the older, unstopped turn.
  assert.equal(registerEffect({ agent: c, id: 'earlier' }, { kind: 'outside' }).id, 'earlier');
});

// Review defect 1: a live turn started with plain chat() (as the WebSocket
// path does), no effect registered, stopped by Think's request id.
test('a live turn the package did not start, with no effect yet, is stopped by its request id and cancelChat is called', async () => {
  const a = new FakeThink();
  let ended = false;
  void a.chat({}, {}).then(() => { ended = true; });
  const rid = a.activeTurn.requestId;
  await guardTurn(a, { requestId: rid, trigger: 'ws-chat' });
  const r = await stopThink(a, rid, { settleMs: 200 });
  await sleep(5);
  assert.equal(r.verdict, 'stopped', JSON.stringify(r));
  assert.equal(r.block, undefined);
  assert.ok(a.calls.some(([k, x]) => k === 'cancelChat' && x === rid), 'cancelChat called');
  assert.ok(ended, 'turn ended');
  assert.ok(isStopped(a, rid));
});

// Review defect 2 (probe C): an old, cleanly stopped submission must not decline recovery of an unrelated later turn.
test('recovery: an old stopped submission does not decline recovery of an unrelated later turn', async () => {
  const db = new DatabaseSync(':memory:');
  const a = new FakeThink(db);
  await submitTurn(a, 'old-sub', []);
  assert.equal((await stopThink(a, 'old-sub', { settleMs: 100 })).verdict, 'stopped');
  void chatTurn(a, 'new-turn', {}, {});
  const newRid = a.activeTurn.requestId;
  const b = new FakeThink(db); // after eviction: same SQLite, fresh memory, no active turn
  assert.equal(recoveryStopped(b, { requestId: newRid, recoveryRootRequestId: newRid }), false);
  assert.equal(recoveryStopped(b), false, 'no context: only the latest turn counts');
  assert.equal(db.prepare("SELECT state FROM seams_think_turns WHERE id='old-sub'").get().state, 'finished');
  assert.doesNotThrow(() => registerEffect(b, { kind: 'schedule' }));
});

// Review defect 2 (probe D): an old chat turn stopped after an eviction, then an unrelated later turn recovers.
test('recovery: an old chat turn stopped after an eviction does not decline recovery of an unrelated later turn', async () => {
  const db = new DatabaseSync(':memory:');
  const a = new FakeThink(db);
  void chatTurn(a, 'old-chat', {}, {});
  const oldRid = a.activeTurn.requestId;
  const b = new FakeThink(db); // the stop lands on the restarted object
  assert.equal((await stopThink(b, 'old-chat', { settleMs: 100 })).verdict, 'stopped');
  void chatTurn(b, 'new-turn', {}, {});
  const newRid = b.activeTurn.requestId;
  const c = new FakeThink(db);
  assert.equal(recoveryStopped(c, { requestId: newRid }), false);
  assert.equal(recoveryStopped(c), false);
  assert.equal(recoveryStopped(c, { requestId: oldRid }), true, 'the stopped turn itself is still declined');
  assert.equal(db.prepare("SELECT state FROM seams_think_turns WHERE id='old-chat'").get().state, 'finished');
});

test('guardTurn: a ws-chat turn does not query submissions; a submission turn binds its seamsSubmit row', async () => {
  const a = new FakeThink();
  await submitTurn(a, 'sub-g', []);
  let inspected = 0; const inspect = a.inspectSubmission.bind(a);
  a.inspectSubmission = async (id) => { inspected++; return inspect(id); };
  await guardTurn(a, { requestId: 'req-ws', trigger: 'ws-chat' });
  assert.equal(inspected, 0);
  await guardTurn(a, { requestId: 'sreq-sub-g', trigger: 'submission' });
  assert.equal(inspected, 1);
  assert.equal(readReceipt(a, 'sreq-sub-g'), null);
  await stopThink(a, 'sreq-sub-g', { settleMs: 100 });
  assert.ok(isStopped(a, 'sub-g'), 'the request id resolved to the submission row');
});
