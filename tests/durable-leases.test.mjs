// Durable leases (DurableRunLeases) and the upload intent recorded before createMultipartUpload().
// A "restart" is a new DurableRunLeases on the same storage: everything in memory is gone, storage stays.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {stop, reconcile, queueAdapter, guardedEffect, r2MultipartAdapter, guardedComplete, DurableRunLeases, settleProduct} from '../packages/stop/dist/index.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
// Durable Object storage, KV API subset.
function memStorage() {
  const m = new Map();
  return {m,
    get: async k => structuredClone(m.get(k)),
    // put(key, value) or put(entries): the multi-key form is one atomic write, as in Durable Object storage.
    put: async (k, v) => { if (typeof k === 'object') for (const [kk, vv] of Object.entries(k)) m.set(kk, structuredClone(vv)); else m.set(k, structuredClone(v)); },
    delete: async k => m.delete(k),
    list: async ({prefix}) => new Map([...m].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => [k, structuredClone(v)])),
  };
}
function base(products, started = 1) {
  const intent = {runId: 'r', started, alreadyFinished: false};
  return {intent, env: {
    store: {begin: async () => intent, save: async () => {}},
    workflow: {status: async () => 'terminated', terminate: async () => {}},
    resources: {cancel: async () => ({ok: true}), inventory: async () => ({alarm_scheduled: false, sockets: [], rpc_sessions: 0})},
    outside: {cancel: async () => ({ok: true, fenced: true, running: []}), jobs: async () => []},
    recovery: {schedule: async () => {}}, products}};
}
// The v3 example's in-memory ports (fence durable, leases in memory), for the counterfactual.
function memoryQueuePort(storage) {
  const held = new Set();
  return {
    fence: async () => { await storage.put('fence', 1); return {fenced_at: 1}; },
    leases: async () => ({fenced: !!(await storage.get('fence')), held: [...held], granted_before_fence: (await storage.get('granted')) ?? []}),
    acquire: async (_, op) => { if (await storage.get('fence')) return null; held.add(op); await storage.put('granted', [...((await storage.get('granted')) ?? []), op]); return {lease: op}; },
    release: async (_, op) => { held.delete(op); },
  };
}

test('durable: a queue effect in flight across a restart keeps the stop at stopping until it ends; recovery finishes', async () => {
  const st = memStorage(), ledger = [];
  let landed;
  const gate = new Promise(r => { landed = r; });
  const before = new DurableRunLeases(st);
  // The consumer takes the lease (written before the effect starts), then the outside call is in flight.
  const effect = guardedEffect(before.queuePort(), 'r', 'm0#1', async () => {
    assert.ok([...st.m.keys()].some(k => k.endsWith(':q:held:m0#1')), 'lease is in storage before the effect starts');
    await gate; ledger.push({op_id: 'm0#1', at: Date.now()});
  });
  await sleep(5);
  // The Durable Object restarts: a new instance on the same storage.
  const after = new DurableRunLeases(st);
  const a = queueAdapter(after.queuePort(), {effects: async () => ledger});
  const f = base([a], Date.now());
  const r = await stop(f.env, 'r', {timeoutMs: 150});
  assert.equal(r.verdict, 'stopping');
  assert.deepEqual(r.unresolved, ['queue']);
  assert.match(r.product_open.queue.join(), /effect in flight: m0#1/);
  // The effect lands; the consumer's release reaches the new instance (same storage).
  landed(); await effect;
  const done = await reconcile(f.env, f.intent);
  assert.equal(done.verdict, 'stopped');
  assert.deepEqual(done.completed_during_stop.map(e => e.id), ['m0#1']);
  // A later delivery is refused by the durable fence.
  assert.equal((await guardedEffect(after.queuePort(), 'r', 'm0#2', async () => { ledger.push({op_id: 'm0#2'}); })).dropped, true);
});

test('counterfactual: with leases in memory, the same restart gives `stopped` while the effect is still in flight', async () => {
  const st = memStorage(), ledger = [];
  let landed;
  const gate = new Promise(r => { landed = r; });
  const effect = guardedEffect(memoryQueuePort(st), 'r', 'm0#1', async () => { await gate; ledger.push({op_id: 'm0#1', at: Date.now()}); });
  await sleep(5);
  const f = base([queueAdapter(memoryQueuePort(st), {effects: async () => ledger})], Date.now());
  const r = await stop(f.env, 'r', {timeoutMs: 150});
  assert.equal(r.verdict, 'stopped');          // the defect the durable store removes
  assert.deepEqual(r.completed_during_stop, []);
  landed(); await effect;
  assert.equal(ledger.length, 1);              // the effect landed after a `stopped` receipt
});

test('durable: a lease whose release never comes is resolved once the ledger records the effect', async () => {
  const st = memStorage(), ledger = [];
  const l = new DurableRunLeases(st);
  await l.acquire('r', 'm1#1');                // the consumer took the lease, then died after its effect
  const f = base([queueAdapter(new DurableRunLeases(st).queuePort(), {effects: async () => ledger})], Date.now());
  assert.equal((await stop(f.env, 'r', {timeoutMs: 120})).verdict, 'stopping');
  ledger.push({op_id: 'm1#1', at: Date.now()});
  const r = await reconcile(f.env, f.intent);
  assert.equal(r.verdict, 'stopped');
  assert.deepEqual(r.completed_during_stop.map(e => e.id), ['m1#1']);
  assert.deepEqual((await l.leases('r')).held, ['m1#1'], 'the lease itself is still recorded');
});

test('durable: an op id reused across attempts: the earlier attempt on the ledger does not mark the retry as landed', async () => {
  // Reused op id: attempt 1 of msg-7 lands and is released; attempt 2 reuses the op id and is in flight
  // at the stop. Before the fix the ledger record of attempt 1 made the held lease count as landed: `stopped`.
  const st = memStorage(), ledger = [];
  const l = new DurableRunLeases(st);
  await guardedEffect(l.queuePort(), 'r', 'msg-7', async () => { ledger.push({op_id: 'msg-7', at: Date.now()}); });
  await sleep(5);
  let landed;
  const gate = new Promise(r => { landed = r; });
  const retry = guardedEffect(l.queuePort(), 'r', 'msg-7', async () => { await gate; ledger.push({op_id: 'msg-7', at: Date.now()}); });
  await sleep(5);
  const f = base([queueAdapter(new DurableRunLeases(st).queuePort(), {effects: async () => ledger})], Date.now());
  const r = await stop(f.env, 'r', {timeoutMs: 120});
  assert.equal(r.verdict, 'stopping', 'the retried effect is still in flight');
  assert.match(r.product_open.queue.join(), /effect in flight: msg-7/);
  landed(); await retry;
  const done = await reconcile(f.env, f.intent);
  assert.equal(done.verdict, 'stopped');
  assert.deepEqual(done.completed_during_stop.map(e => e.id), ['msg-7']);
  // A lost release is still resolved by observation once the retry's own effect is on the ledger.
  const st2 = memStorage(), ledger2 = [{op_id: 'msg-8', at: Date.now() - 1000}];
  await new DurableRunLeases(st2).acquire('r', 'msg-8');       // retry took the lease, then died after its effect
  const f2 = base([queueAdapter(new DurableRunLeases(st2).queuePort(), {effects: async () => ledger2})], Date.now());
  assert.equal((await stop(f2.env, 'r', {timeoutMs: 100})).verdict, 'stopping', 'only the earlier attempt is on the ledger');
  ledger2.push({op_id: 'msg-8', at: Date.now()});
  assert.equal((await reconcile(f2.env, f2.intent)).verdict, 'stopped');
});

test('durable: a queue lease past its TTL with no ledger record is no longer in flight', async () => {
  const st = memStorage();
  let t = 1000;
  const l = new DurableRunLeases(st, {leaseTtlMs: 500, now: () => t});
  await l.acquire('r', 'm0#1');
  assert.deepEqual((await l.leases('r')).held, ['m0#1']);
  t += 499; assert.deepEqual((await l.leases('r')).held, ['m0#1']);
  t += 1; assert.deepEqual((await l.leases('r')).held, []);
  assert.deepEqual((await l.leases('r')).granted_before_fence, ['m0#1']);
});

test('durable: fence is kept across a restart and refuses leases, complete() and new uploads', async () => {
  const st = memStorage();
  const {fenced_at} = await new DurableRunLeases(st).fence('r');
  const l = new DurableRunLeases(st);
  assert.equal((await l.fence('r')).fenced_at, fenced_at);
  assert.equal(await l.acquire('r', 'x'), null);
  assert.equal(await l.r2Port().acquire('r', 'u1'), false);
  assert.equal(await l.intendUpload('r', 'k'), false);
});

function fakeBucket() {
  const uploads = new Map(), objects = new Map(); let n = 0;
  const gone = () => Error('The specified multipart upload does not exist. (10024)');
  return {uploads, objects,
    create(key) { const id = `u${++n}`; uploads.set(id, {key}); return id; },
    head: async key => objects.get(key) ?? null,
    resumeMultipartUpload: (key, id) => ({
      abort: async () => { if (!uploads.delete(id)) throw gone(); },
      uploadPart: async () => { if (!uploads.has(id)) throw gone(); return {}; },
      complete: async () => { if (!uploads.has(id)) throw gone(); uploads.delete(id); objects.set(key, {key}); },
    }),
    list: async key => [...uploads].filter(([, u]) => u.key === key).map(([uploadId]) => ({key, uploadId})),
  };
}

test('durable r2: complete() landed but the restart lost its release: the stop discloses the object and confirms', async () => {
  const st = memStorage(), b = fakeBucket(), l = new DurableRunLeases(st);
  assert.equal(await l.intendUpload('r', 'k'), true);
  const id = b.create('k');
  await l.uploadCreated('r', 'k', id);
  // guardedComplete's lease is written, complete() lands, then the object restarts before release().
  assert.equal(await l.r2Port().acquire('r', id), true);
  await b.resumeMultipartUpload('k', id).complete();
  const f = base([r2MultipartAdapter(new DurableRunLeases(st).r2Port(), b)], Date.now());
  const r = await stop(f.env, 'r');
  assert.equal(r.verdict, 'stopped');
  assert.deepEqual(r.completed_during_stop.map(e => e.id), ['r2:k']);
});

test('durable r2: an unrecorded completion is placed by the object `uploaded` time when R2 gives one', async () => {
  for (const [uploadedOffset, listed] of [[-5000, false], [+50, true]]) {
    const st = memStorage(), b = fakeBucket(), l = new DurableRunLeases(st);
    await l.intendUpload('r', 'k'); const id = b.create('k'); await l.uploadCreated('r', 'k', id);
    await l.r2Port().acquire('r', id);
    await b.resumeMultipartUpload('k', id).complete();   // published; the restart loses the release
    const stopAt = Date.now();
    b.objects.set('k', {key: 'k', uploaded: new Date(stopAt + uploadedOffset)});
    const r = await stop(base([r2MultipartAdapter(new DurableRunLeases(st).r2Port(), b)], stopAt).env, 'r');
    assert.equal(r.verdict, 'stopped');
    assert.deepEqual(r.completed_during_stop.map(e => e.id), listed ? ['r2:k'] : [], `uploaded ${uploadedOffset} ms from the stop`);
  }
});

test('durable r2: complete() in flight across a restart is open until it ends; an abort that wins leaves nothing', async () => {
  const st = memStorage(), b = fakeBucket(), l = new DurableRunLeases(st);
  await l.intendUpload('r', 'k'); const id = b.create('k'); await l.uploadCreated('r', 'k', id);
  await l.r2Port().acquire('r', id);           // lease taken; the complete() request has not reached R2 yet
  const after = new DurableRunLeases(st);
  // An adapter whose cancel cannot abort (so the upload stays live) shows the lease as in flight.
  const noAbort = {...r2MultipartAdapter(after.r2Port(), b), cancel: async () => { await after.fence('r'); return {ok: true}; }};
  const f = base([noAbort], Date.now());
  const r = await stop(f.env, 'r', {timeoutMs: 120});
  assert.equal(r.verdict, 'stopping');
  assert.match(r.product_open.r2_multipart.join(), /complete\(\) in flight/);
  // The real adapter aborts the upload; the late complete() then fails and nothing is published.
  f.env.products = [r2MultipartAdapter(after.r2Port(), b)];
  const done = await reconcile(f.env, f.intent);
  assert.equal(done.verdict, 'stopped');
  assert.deepEqual(done.completed_during_stop, []);
  await assert.rejects(b.resumeMultipartUpload('k', id).complete(), /10024/);
  assert.equal(b.objects.size, 0);
});

test('durable r2: guardedComplete through the durable port records completion and clears the lease', async () => {
  const st = memStorage(), b = fakeBucket(), l = new DurableRunLeases(st);
  await l.intendUpload('r', 'k'); const id = b.create('k'); await l.uploadCreated('r', 'k', id);
  const t0 = Date.now();
  assert.equal((await guardedComplete(l.r2Port(), 'r', id, () => b.resumeMultipartUpload('k', id).complete())).refused, false);
  const s = await l.r2Port().uploads('r');
  assert.deepEqual(s.completing, []);
  assert.equal(s.uploads[0].completed_before_fence, true);
  assert.ok(s.uploads[0].completed_at >= t0);
});

test('upload intent: a stop during an upload create waits for the create; the creator aborts on return', async () => {
  const st = memStorage(), b = fakeBucket(), l = new DurableRunLeases(st);
  const f = base([r2MultipartAdapter(l.r2Port(), b)], Date.now());
  // The driver records the intent, then the create is in flight (R2 has created it; the id is not back yet).
  assert.equal(await l.intendUpload('r', 'k'), true);
  const id = b.create('k');
  const stopping = stop(f.env, 'r', {timeoutMs: 1000});
  await sleep(60);
  // The create returns: record it; the run is fenced, so abort it now.
  const {fenced} = await l.uploadCreated('r', 'k', id);
  assert.equal(fenced, true);
  await b.resumeMultipartUpload('k', id).abort();
  const r = await stopping;
  assert.equal(r.verdict, 'stopped');
  assert.equal(b.uploads.size, 0);
  // Without the intent the same stop would have confirmed at once with the upload still open.
  const st2 = memStorage(), l2 = new DurableRunLeases(st2), id2 = b.create('k2');
  const f2 = base([r2MultipartAdapter(l2.r2Port(), b)], Date.now());
  assert.equal((await stop(f2.env, 'r', {timeoutMs: 100})).verdict, 'stopped');
  assert.equal(b.uploads.has(id2), true, 'unrecorded upload left open behind a stopped receipt');
});

test('upload intent: the id is lost (restart during create); without listing the receipt stays stopping and says why', async () => {
  const st = memStorage(), b = fakeBucket(), l = new DurableRunLeases(st);
  await l.intendUpload('r', 'k');
  b.create('k');                               // created in R2; the object restarted before uploadCreated()
  const f = base([r2MultipartAdapter(new DurableRunLeases(st).r2Port(), b)], Date.now());
  const r = await stop(f.env, 'r', {timeoutMs: 100});
  assert.equal(r.verdict, 'stopping');
  assert.match(r.product_open.r2_multipart.join(), /upload being created, no upload id recorded yet: k/);
  assert.equal(b.uploads.size, 1);
});

test('upload intent: with a listing port, cancel aborts the unrecorded upload and the intent resolves after the grace period', async () => {
  const st = memStorage(), b = fakeBucket(), l = new DurableRunLeases(st, {now: () => Date.now() - 10_000});
  await l.intendUpload('r', 'k');               // recorded 10 s ago
  const lost = b.create('k');
  const known = b.create('other'); await l.uploadCreated('r', 'other', known);
  const a = r2MultipartAdapter(new DurableRunLeases(st).r2Port(), b, 'r2_multipart', {listUploads: b.list, intentGraceMs: 5_000});
  const r = await stop(base([a], Date.now()).env, 'r');
  assert.equal(b.uploads.has(lost), false, 'unrecorded upload at the intent key aborted');
  assert.equal(r.verdict, 'stopped');
  // inside the grace period the intent stays open even when nothing is listed
  const st2 = memStorage(), l2 = new DurableRunLeases(st2);
  await l2.intendUpload('r', 'k3');
  const a2 = r2MultipartAdapter(l2.r2Port(), b, 'r2_multipart', {listUploads: b.list, intentGraceMs: 5_000});
  assert.equal((await stop(base([a2], Date.now()).env, 'r', {timeoutMs: 100})).verdict, 'stopping');
});

test('upload intent: a stale intent (crash between recording the upload and deleting the intent) is ignored', async () => {
  const st = memStorage(), b = fakeBucket(), l = new DurableRunLeases(st);
  await l.intendUpload('r', 'k');
  const intentKey = [...st.m.keys()].find(k => k.includes(':r2:intent:'));
  const intent = st.m.get(intentKey);
  const id = b.create('k');
  await l.uploadCreated('r', 'k', id);
  st.m.set(intentKey, intent);                 // the intent delete was lost: crash after the record was written
  const f = base([r2MultipartAdapter(new DurableRunLeases(st).r2Port(), b)], Date.now());
  const r = await stop(f.env, 'r', {timeoutMs: 150});
  assert.equal(r.verdict, 'stopped', 'the recorded upload was aborted; the stale intent does not hold the receipt');
  assert.equal(b.uploads.size, 0);
  // A new intent at the same key (a second create) is not taken for the stale one.
  const st2 = memStorage(), l2 = new DurableRunLeases(st2);
  await l2.intendUpload('r', 'k'); await l2.uploadCreated('r', 'k', b.create('k'));
  await l2.intendUpload('r', 'k');             // second create in flight, no id yet
  const r2 = await stop(base([r2MultipartAdapter(new DurableRunLeases(st2).r2Port(), b)], Date.now()).env, 'r', {timeoutMs: 100});
  assert.equal(r2.verdict, 'stopping');
  assert.match(r2.product_open.r2_multipart.join(), /upload being created, no upload id recorded yet: k/);
});

test('durable: a queue lease is written as one multi-key put (held and granted together)', async () => {
  const st = memStorage(), calls = [];
  const put = st.put;
  st.put = async (k, v) => { calls.push(typeof k === 'object' ? Object.keys(k).map(x => x.split(':').slice(-2).join(':')) : [k]); return put(k, v); };
  await new DurableRunLeases(st).acquire('r', 'm0#1');
  assert.deepEqual(calls, [['held:m0#1', 'granted:m0#1']]);
  const l = await new DurableRunLeases(st).leases('r');
  assert.deepEqual(l.held, ['m0#1']);
  assert.equal(typeof l.held_at['m0#1'], 'number');
});

test('settleProduct retries a failed inventory (object restarting) within the bound', async () => {
  let calls = 0;
  const p = {name: 'x', cancel: async () => ({ok: true}),
    inventory: async () => { if (++calls < 3) throw Error('Durable Object reset'); return {}; },
    confirm: () => ({ok: true})};
  assert.equal((await settleProduct(p, 'r', AbortSignal.timeout(1000), undefined, 5)).ok, true);
  assert.equal(calls, 3);
  const always = {...p, inventory: async () => { throw Error('down'); }};
  await assert.rejects(settleProduct(always, 'r', AbortSignal.timeout(60), undefined, 5), /down/);
  const later = {...p, inventory: async () => { if (++calls > 4) throw Error('down'); return {}; }, confirm: () => ({ok: false, open: ['x']})};
  calls = 0;
  const c = await settleProduct(later, 'r', AbortSignal.timeout(80), undefined, 5);
  assert.equal(c.ok, false);
  assert.match(c.open.join(), /observation failed: Error: down/);
});
