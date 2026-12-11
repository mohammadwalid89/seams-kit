import {test} from 'node:test';
import assert from 'node:assert/strict';
import {stop, reconcile, queueAdapter, guardedEffect, r2MultipartAdapter, guardedComplete, uploadLive, aiCallAdapter, AiCallRegistry, settleProduct} from '../packages/stop/dist/index.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
function base(products) {
  const intent = {runId: 'r', started: 1, alreadyFinished: false}; let saved;
  return {intent, get saved() { return saved; }, env: {
    store: {begin: async () => intent, save: async r => { saved = r; }},
    workflow: {status: async () => 'terminated', terminate: async () => {}},
    resources: {cancel: async () => ({ok: true}), inventory: async () => ({alarm_scheduled: false, sockets: [], rpc_sessions: 0})},
    outside: {cancel: async () => ({ok: true, fenced: true, running: []}), jobs: async () => []},
    recovery: {schedule: async () => {}}, products}};
}
// One linearizable store, as a Durable Object would give.
function queueStore() {
  const s = {fenced: false, held: new Set(), before: new Set()};
  return {s, port: {
    fence: async () => { s.fenced = true; return {fenced_at: 1}; },
    leases: async () => ({fenced: s.fenced, held: [...s.held], granted_before_fence: [...s.before]}),
    acquire: async (_, op) => { if (s.fenced) return null; s.held.add(op); s.before.add(op); return {lease: op}; },
    release: async (_, op) => { s.held.delete(op); },
  }};
}

test('queue: a fenced consumer drops the message before any effect, across retries and DLQ', async () => {
  const q = queueStore(), ledger = [];
  const a = queueAdapter(q.port, {effects: async () => ledger});
  const f = base([a]);
  assert.equal((await stop(f.env, 'r')).verdict, 'stopped');
  for (const op of ['m0#1', 'm0#2', 'dlq:m0']) {
    const r = await guardedEffect(q.port, 'r', op, async () => { ledger.push({op_id: op}); });
    assert.equal(r.dropped, true);
  }
  assert.deepEqual(ledger, []);
  assert.equal((await reconcile(f.env, f.intent)).verdict, 'stopped');
});

test('queue: an effect mid-commit at the fence drains within the bound and is disclosed', async () => {
  const q = queueStore(), ledger = [];
  const a = queueAdapter(q.port, {effects: async () => ledger});
  const p = guardedEffect(q.port, 'r', 'm1#1', async () => { await sleep(80); ledger.push({op_id: 'm1#1'}); });
  await sleep(5);
  const f = base([a]);
  const r = await stop(f.env, 'r', {timeoutMs: 1000});
  await p;
  assert.equal(r.verdict, 'stopped');
  assert.deepEqual(r.completed_during_stop.map(e => e.id), ['m1#1']);
});

test('queue: effects completed before the stop was requested are not listed as completed during the stop', async () => {
  const q = queueStore(), ledger = [];
  const a = queueAdapter(q.port, {effects: async () => ledger});
  // m0#1 ran and finished well before anyone asked to stop (a lease, then an effect, then release)
  await guardedEffect(q.port, 'r', 'm0#1', async () => { ledger.push({op_id: 'm0#1', at: Date.now() - 1000}); });
  // m1#1 is mid-commit when the stop arrives and lands after the stop was requested
  const p = guardedEffect(q.port, 'r', 'm1#1', async () => { await sleep(80); ledger.push({op_id: 'm1#1', at: Date.now()}); });
  // m2#1 has no timestamp from the ledger: it cannot be placed before the stop, so it stays disclosed
  await guardedEffect(q.port, 'r', 'm2#1', async () => { ledger.push({op_id: 'm2#1'}); });
  await sleep(5);
  const f = base([a]);
  f.env.store.begin = async (id, now) => ({...f.intent, started: now});
  const r = await stop(f.env, 'r', {timeoutMs: 1000});
  await p;
  assert.equal(r.verdict, 'stopped');
  assert.deepEqual(r.completed_during_stop.map(e => e.id).sort(), ['m1#1', 'm2#1']);
  // without a stop time (an adapter used on its own) every pre-fence-lease effect is still disclosed
  assert.deepEqual(a.confirm(await a.inventory('r', AbortSignal.timeout(100))).completed.map(e => e.id).sort(), ['m0#1', 'm1#1', 'm2#1']);
});

test('queue: an effect with no pre-fence lease (un-fenced consumer) is never confirmed', async () => {
  const q = queueStore(), ledger = [{op_id: 'rogue'}];
  const f = base([queueAdapter(q.port, {effects: async () => ledger})]);
  const r = await stop(f.env, 'r', {timeoutMs: 100});
  assert.equal(r.verdict, 'stopping');
  assert.deepEqual(r.unresolved, ['queue']);
  assert.match(r.product_open.queue.join(), /rogue/);
});

test('queue: a lease held past the bound leaves the component unresolved; ledger failure too', async () => {
  const q = queueStore();
  await q.port.acquire('r', 'stuck');
  const f = base([queueAdapter(q.port, {effects: async () => []})]);
  assert.equal((await stop(f.env, 'r', {timeoutMs: 100})).verdict, 'stopping');
  await q.port.release('r', 'stuck');
  assert.equal((await reconcile(f.env, f.intent)).verdict, 'stopped');
  f.env.products = [queueAdapter(q.port, {effects: async () => { throw Error('ledger down'); }})];
  assert.equal((await reconcile(f.env, f.intent, {timeoutMs: 100})).verdict, 'stopping');
});

function fakeBucket() {
  const uploads = new Map(), objects = new Map(); let n = 0;
  const gone = () => Error('uploadPart: The specified multipart upload does not exist. (10024)');
  return {uploads, objects,
    create(key) { const id = `u${++n}`; uploads.set(id, {key, parts: 0}); return id; },
    head: async key => objects.get(key) ?? null,
    resumeMultipartUpload: (key, id) => ({
      abort: async () => { uploads.delete(id); },
      uploadPart: async () => { if (!uploads.has(id)) throw gone(); uploads.get(id).parts++; return {}; },
      complete: async () => { if (!uploads.has(id)) throw Error('completeMultipartUpload: The specified multipart upload does not exist. (10024)'); uploads.delete(id); objects.set(key, {key}); },
    })};
}
function r2Store() {
  const s = {fenced: false, completing: new Set(), uploads: []};
  return {s, port: {
    fence: async () => { s.fenced = true; return s.uploads; },
    uploads: async () => ({fenced: s.fenced, completing: [...s.completing], uploads: s.uploads}),
    acquire: async (_, id) => { if (s.fenced) return false; s.completing.add(id); return true; },
    release: async (_, id, done, at) => { s.completing.delete(id); if (done) Object.assign(s.uploads.find(u => u.uploadId === id), {completed_before_fence: true, completed_at: at}); },
  }};
}

test('r2: stop between parts and complete aborts the upload and refuses a late complete()', async () => {
  const b = fakeBucket(), st = r2Store(), id = b.create('k');
  st.s.uploads.push({key: 'k', uploadId: id});
  await b.resumeMultipartUpload('k', id).uploadPart(1, 'a');
  const f = base([r2MultipartAdapter(st.port, b)]);
  assert.equal((await stop(f.env, 'r')).verdict, 'stopped');
  assert.equal(await uploadLive(b, 'k', id), false);
  const late = await guardedComplete(st.port, 'r', id, () => b.resumeMultipartUpload('k', id).complete());
  assert.equal(late.refused, true);
  // even an un-fenced complete() cannot publish: the upload is gone
  await assert.rejects(b.resumeMultipartUpload('k', id).complete(), /10024/);
  assert.equal(b.objects.size, 0);
});

test('r2: an open upload or an object published without a pre-fence complete is unresolved', async () => {
  const b = fakeBucket(), st = r2Store(), id = b.create('k');
  st.s.uploads.push({key: 'k', uploadId: id});
  const noAbort = {...r2MultipartAdapter(st.port, b), cancel: async () => { await st.port.fence('r'); return {ok: true}; }};
  const f = base([noAbort]);
  const r = await stop(f.env, 'r', {timeoutMs: 100});
  assert.equal(r.verdict, 'stopping');
  assert.match(r.product_open.r2_multipart.join(), /upload still open/);
  b.objects.set('k', {});
  b.uploads.delete(id);
  const r2 = await reconcile(f.env, f.intent, {timeoutMs: 100});
  assert.match(r2.product_open.r2_multipart.join(), /object published/);
});

test('r2: an upload completed before the fence is disclosed, not aborted', async () => {
  const b = fakeBucket(), st = r2Store(), id = b.create('k');
  st.s.uploads.push({key: 'k', uploadId: id});
  await guardedComplete(st.port, 'r', id, () => b.resumeMultipartUpload('k', id).complete());
  const f = base([r2MultipartAdapter(st.port, b)]);
  const r = await stop(f.env, 'r');
  assert.equal(r.verdict, 'stopped');
  assert.deepEqual(r.completed_during_stop.map(e => e.id), ['r2:k']);
});

test('r2: an upload completed before the stop request is not listed as completed during the stop', async () => {
  // Before the fix, confirm() ignored the stop time and listed every pre-fence completion.
  const b = fakeBucket(), st = r2Store(), early = b.create('early'), late = b.create('late'), untimed = b.create('untimed');
  st.s.uploads.push({key: 'early', uploadId: early}, {key: 'late', uploadId: late}, {key: 'untimed', uploadId: untimed});
  const t0 = Date.now();
  await guardedComplete(st.port, 'r', early, () => b.resumeMultipartUpload('early', early).complete());
  assert.ok(st.s.uploads[0].completed_at >= t0, 'guardedComplete records when complete() returned');
  await guardedComplete(st.port, 'r', late, () => b.resumeMultipartUpload('late', late).complete());
  await guardedComplete(st.port, 'r', untimed, () => b.resumeMultipartUpload('untimed', untimed).complete());
  delete st.s.uploads[2].completed_at;              // an integration that does not record the time
  st.s.uploads[0].completed_at = 1000;              // returned before the stop request (t=2000)
  st.s.uploads[1].completed_at = 2500;              // returned after the stop request, before the fence
  const a = r2MultipartAdapter(st.port, b);
  await a.cancel('r');
  const c = a.confirm(await a.inventory('r'), 2000);
  assert.equal(c.ok, true);
  assert.deepEqual(c.completed.map(e => e.id), ['r2:late', 'r2:untimed']);
  // used on its own (no stop time): every pre-fence completion is disclosed
  assert.deepEqual(a.confirm(await a.inventory('r')).completed.map(e => e.id), ['r2:early', 'r2:late', 'r2:untimed']);
  // through stop(): Intent.started is the stop time
  const f = base([a]); f.intent.started = 2000;
  const r = await stop(f.env, 'r');
  assert.equal(r.verdict, 'stopped');
  assert.deepEqual(r.completed_during_stop.map(e => e.id), ['r2:late', 'r2:untimed']);
});

function slowStream(tokens, ms, log) {
  let i = 0, timer;
  return new ReadableStream({
    pull(c) { return new Promise(res => { timer = setTimeout(() => { if (i >= tokens) c.close(); else { log.push(i); c.enqueue(`t${i++}`); } res(); }, ms); }); },
    cancel() { clearTimeout(timer); log.push('cancelled'); },
  });
}

test('ai: fencing aborts the signal, cancels the stream, and no token reaches the sink after', async () => {
  const reg = new AiCallRegistry(), produced = [], sink = [];
  const call = reg.begin();
  const reader = call.stream(slowStream(100, 10, produced)).getReader();
  const consume = (async () => { try { for (;;) { const r = await reader.read(); if (r.done) break; if (reg.deliver()) sink.push(r.value); } } catch {} })();
  await sleep(60);
  const f = base([aiCallAdapter({cancel: () => reg.fence(), inventory: async () => reg.inventory()})]);
  const r = await stop(f.env, 'r');
  const at = sink.length;
  await consume; await sleep(50);
  assert.equal(r.verdict, 'stopped');
  assert.equal(call.signal.aborted, true);
  assert.equal(sink.length, at);
  assert.ok(produced.includes('cancelled'));
  assert.ok(produced.filter(x => x !== 'cancelled').length < 20);
  assert.throws(() => reg.begin(), /fenced/);
});

test('ai: an unfenced registry or an open call does not confirm', async () => {
  const a = aiCallAdapter({cancel: async () => ({ok: true}), inventory: async () => ({fenced: false, open: 1, refused_after_fence: 0})});
  const c = await settleProduct(a, 'r', AbortSignal.timeout(80));
  assert.equal(c.ok, false);
  assert.equal(c.open.length, 2);
  const f = base([a]);
  assert.deepEqual((await stop(f.env, 'r', {timeoutMs: 80})).unresolved, ['ai_call']);
});

test('no products: receipts are unchanged (no product_open, same components)', async () => {
  const f = base(undefined);
  const r = await stop(f.env, 'r');
  assert.equal(r.verdict, 'stopped');
  assert.deepEqual(Object.keys(r.components).sort(), ['effects', 'outside', 'timers', 'workflow']);
  assert.equal('product_open' in r, false);
});
