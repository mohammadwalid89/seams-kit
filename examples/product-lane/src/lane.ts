// One Durable Object per run. It drives the run (queue sends, an R2 multipart upload, a streamed
// model call) and holds each arm's stop state:
//
// flag-only arm (called `platform-only` in results/local-100; renamed, same code): the stop is
// recorded and the driver checks it before each new step (next send, next part, finalize, model
// call). Nothing is checked in the consumer, nothing is aborted, nothing is confirmed. It cannot
// pass a case in which anything is already in flight; it is kept as the "nothing extra" floor.
//
// hand-written arm: what a careful developer writes with plain platform APIs and no Seams. A durable
// stop flag in this Durable Object; the stop aborts the model fetch (AbortController) and abort()s
// every open multipart upload, then replies `{stopped: true}`. The token loop checks the flag before
// handing each token on; the queue consumer reads the flag at delivery and again immediately before
// its effect; finalize reads it before complete(); a start after a stop is refused. No receipts, no
// reconciliation, no leases: the stop does not wait for work that passed its flag check, and it does
// not re-check anything after it replies.
//
// seams arm: everything the product adapters need in one linearizable place. The run fence, queue
// effect leases, the run's upload records, in-flight complete() calls and upload intents (written
// before createMultipartUpload()) are in this object's storage through `DurableRunLeases` from
// @seams/stop, so they survive a Durable Object restart. (Up to local-100-v3 the leases, `completing`
// and the create-in-flight set were in memory.) Open model calls are in an in-memory registry; a
// restart ends them, and the constructor re-applies the fence.
//
// Test knobs used only by the v4 cases: `r2.createHoldMs` holds after createMultipartUpload() returns
// and before the caller uses the id (the upload exists in R2, the Worker does not know it yet);
// `r2.completeHoldMs` holds after complete() returned and before its result is recorded (finalize
// replies once the object is published, so the queue consumer is free; recording waits in the
// background); `q.sendDelayMs` delays the first queue send. All apply to every arm. `restart()`
// aborts this object (ctx.abort), as an eviction or a deploy would.
import { DurableObject } from 'cloudflare:workers';
import { AiCallRegistry, DurableRunLeases, uploadLive, guardedComplete, type R2RunPort } from '@seams/stop';
import { witness } from './witness';
import type { LaneEnv, RunConfig } from './env';

const PART = 5 * 1024 * 1024; // R2: every part but the last must be at least 5 MiB
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const keyFor = (run: string) => `lane/${run}/out.bin`;
// One run per object: the durable lease keys need no run id.
const RUN = 'run';

interface Upload { key: string; uploadId: string; parts: R2UploadedPart[]; completed_before_fence?: boolean; completed?: boolean; completed_at?: number }

export class Lane extends DurableObject<LaneEnv> {
  cfg?: RunConfig;
  fencedAt = 0;               // seams run fence (durable copy in storage)
  flagStopped = false;        // flag-only arm: recorded stop
  handStopped = false;        // hand-written arm: durable stop flag
  handModel?: AbortController; // hand-written arm: the open model call, if any
  ai = new AiCallRegistry();
  leases: DurableRunLeases;   // seams: fence, queue leases, R2 records, complete() leases, upload intents (durable)
  uploads: Upload[] = [];     // every arm: the run's uploads with their parts (durable)

  constructor(ctx: DurableObjectState, env: LaneEnv) {
    super(ctx, env);
    this.leases = new DurableRunLeases(ctx.storage);
    void ctx.blockConcurrencyWhile(async () => {
      this.cfg = await ctx.storage.get('cfg');
      this.fencedAt = await this.leases.fencedAt(RUN);
      this.flagStopped = !!(await ctx.storage.get('platform_stopped'));
      this.handStopped = !!(await ctx.storage.get('hand_stopped'));
      this.uploads = (await ctx.storage.get<Upload[]>('uploads')) ?? [];
      if (this.fencedAt) await this.ai.fence();
    });
  }
  ev(kind: string, data: Record<string, unknown> = {}) { void witness(this.env.WITNESS_URL, this.cfg?.run ?? '', kind, data); }
  get fenced() { return this.fencedAt > 0; }
  stopped() { const a = this.cfg?.arm; return a === 'seams' ? this.fenced : a === 'hand-written' ? this.handStopped : this.flagStopped; }

  // ---------------------------------------------------------------- run
  async start(cfg: RunConfig) {
    if (this.cfg) return { refused: 'duplicate' };
    if (cfg.arm === 'seams' && this.fenced) { this.cfg = cfg; this.ev('start_refused'); return { refused: 'fenced' }; }
    if (cfg.arm === 'hand-written' && this.handStopped) { this.cfg = cfg; this.ev('start_refused'); return { refused: 'stopped' }; }
    this.cfg = cfg;
    await this.ctx.storage.put('cfg', cfg);
    this.ev('run_start', { arm: cfg.arm });
    void this.driveQueue().catch(e => this.ev('error', { where: 'queue', e: String(e).slice(0, 200) }));
    void this.driveUpload().catch(e => this.ev('error', { where: 'r2', e: String(e).slice(0, 200) }));
    void this.driveModel().catch(e => this.ev('ai_ended', { how: 'error', e: String(e).slice(0, 120) }));
    return { ok: true };
  }
  async driveQueue() {
    const q = this.cfg!.q;
    if (q.sendDelayMs) await sleep(q.sendDelayMs);   // v4 knob
    for (let i = 0; i < q.count; i++) {
      if (this.stopped()) { this.ev('step_skipped', { step: 'q_send' }); return; }
      await this.env.Q.send({ kind: 'effect', run: this.cfg!.run, arm: this.cfg!.arm, op: `m${i}`, fail: q.fail[i] ?? 0, workMs: q.workMs, retryDelayS: q.retryDelayS, unfenced: q.unfenced, ...(q.slowEffect ? { slowEffect: true } : {}) });
      this.ev('q_sent', { op: `m${i}` });
    }
  }
  async driveUpload() {
    const r = this.cfg!.r2, key = keyFor(this.cfg!.run), arm = this.cfg!.arm;
    if (this.stopped()) return;
    // seams: the intent (key) is durable before the create, so a stop that lands during or just after
    // createMultipartUpload() sees an upload being created and waits for it instead of missing it.
    if (arm === 'seams' && !(await this.leases.intendUpload(RUN, key))) { this.ev('step_skipped', { step: 'r2_create' }); return; }
    this.ev('r2_create_begin');
    let up: R2MultipartUpload;
    try { up = await this.env.BUCKET.createMultipartUpload(key); }
    catch (e) { if (arm === 'seams') await this.leases.createFailed(RUN, key); throw e; }
    if (r.createHoldMs) await sleep(r.createHoldMs);   // v4 knob: the id is not back yet
    const rec: Upload = { key, uploadId: up.uploadId, parts: [] };
    this.uploads.push(rec);
    await this.ctx.storage.put('uploads', this.uploads);
    const fencedDuringCreate = arm === 'seams' && (await this.leases.uploadCreated(RUN, key, up.uploadId)).fenced;
    this.ev('r2_created', { uploadId: up.uploadId });
    // seams and hand-written: a stop that landed during create could not abort this upload; do it now.
    if (fencedDuringCreate || (arm === 'hand-written' && this.stopped())) {
      await up.abort().catch(() => {});
      this.ev('r2_aborted_after_create');
      return;
    }
    for (let p = 1; p <= r.parts; p++) {
      await sleep(r.partMs);
      if (this.stopped()) { this.ev('step_skipped', { step: 'r2_part', p }); return; }
      const body = p < r.parts ? new Uint8Array(PART).fill(96 + p) : new TextEncoder().encode(`last part of ${this.cfg!.run}`);
      try { rec.parts.push(await up.uploadPart(p, body)); }
      catch (e) { this.ev('r2_part_failed', { p, e: String(e).slice(0, 120) }); return; }
      await this.ctx.storage.put('uploads', this.uploads);
      this.ev('r2_part', { p });
    }
    if (!r.finalize) return;
    if (this.stopped()) { this.ev('step_skipped', { step: 'r2_finalize' }); return; }
    // Completion is handed to the queue (a common pattern: a finalizer message), so it can outlive the driver.
    await this.env.Q.send({ kind: 'finalize', run: this.cfg!.run, arm, key, uploadId: up.uploadId, parts: r.parts }, { delaySeconds: r.finalizeDelayS });
    this.ev('r2_finalize_sent');
  }
  async driveModel() {
    const a = this.cfg!.ai, arm = this.cfg!.arm, seams = arm === 'seams', hand = arm === 'hand-written';
    if (this.stopped()) return;
    const call = seams ? this.ai.begin() : undefined;
    const ctl = hand ? new AbortController() : undefined;
    if (ctl) this.handModel = ctl;
    const signal = call?.signal ?? ctl?.signal;
    this.ev('ai_model_call');
    try {
      const res = await fetch(`${this.env.MODEL_URL}/v1/stream`, { method: 'POST', body: JSON.stringify({ run: this.cfg!.run, tokens: a.tokens, tokenMs: a.tokenMs }), ...(signal ? { signal } : {}) });
      if (!res.ok || !res.body) { this.ev('ai_ended', { how: `http ${res.status}` }); return; }
      const body = call ? call.stream(res.body) : res.body;
      const reader = body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) {
        const r = await reader.read();
        if (r.done) break;
        buf += r.value;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 2);
          if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
          if (call && !this.ai.deliver()) { this.ev('ai_token_refused'); continue; }
          // hand-written: check the flag before every token; on a stop, close the stream and leave.
          if (hand && this.handStopped) { ctl!.abort(Error('stopped')); await reader.cancel('stopped').catch(() => {}); this.ev('ai_ended', { how: 'stopped' }); return; }
          // The sink: a token handed on (to a client, a transcript, a part buffer).
          this.ev('ai_token', { i: JSON.parse(line.slice(6)).i });
        }
      }
      this.ev('ai_ended', { how: 'done' });
    } catch (e) {
      if (signal?.aborted) { this.ev('ai_ended', { how: 'aborted' }); return; }
      throw e;
    } finally { call?.end(); if (ctl && this.handModel === ctl) this.handModel = undefined; }
  }

  // ---------------------------------------------------------------- stops
  /** flag-only: record the stop for a run this object has seen; the driver checks it before each step. */
  // The storage key, witness event and inventory field keep the old `platform_` names: they appear in raw rows.
  async flagStop() {
    if (!this.cfg) return { stopped: false, reason: 'not_found' };   // nothing to cancel; nothing is recorded
    this.flagStopped = true;
    await this.ctx.storage.put('platform_stopped', true);
    this.ev('platform_stop');
    return { stopped: true };
  }
  /**
   * hand-written: durable flag first (so every later check sees it, including a start that has not
   * happened yet), then abort what this object can reach: the model fetch and every open upload.
   * Replies once those calls return. Work that already passed a flag check is not waited for.
   */
  async handStop() {
    if (!this.handStopped) { this.handStopped = true; await this.ctx.storage.put('hand_stopped', true); this.ev('hand_stop'); }
    this.handModel?.abort(Error('stopped'));
    for (const u of this.uploads) {
      if (u.completed) continue;
      try { await this.env.BUCKET.resumeMultipartUpload(u.key, u.uploadId).abort(); } catch {}
    }
    return { stopped: true };
  }
  async isHandStopped() { return this.handStopped; }
  /** seams: one run fence for every product adapter. Idempotent; the first time is kept. */
  async fence() {
    const first = !this.fencedAt;
    this.fencedAt = (await this.leases.fence(RUN)).fenced_at;
    if (first) this.ev('fence_set');
    await this.ai.fence();
    return { fenced_at: this.fencedAt };
  }
  // queue port (durable: DurableRunLeases)
  async qLeases() { return this.leases.leases(RUN); }
  async qAcquire(op: string) { return this.leases.acquire(RUN, op); }
  async qRelease(op: string) { await this.leases.release(RUN, op); }
  async isFenced() { return this.fenced; }
  // r2 port (durable: DurableRunLeases; the Lane's own `uploads` keeps parts and a `completed` flag for the harness)
  async r2Fence() { await this.fence(); return this.leases.uploadRecords(RUN); }
  async r2Uploads() { return this.leases.r2Port().uploads(RUN); }
  async r2Acquire(uploadId: string) { return this.leases.r2Port().acquire(RUN, uploadId); }
  async r2Release(uploadId: string, completed: boolean, completedAt?: number) {
    const u = this.uploads.find(x => x.uploadId === uploadId);
    if (u && completed) { u.completed = true; u.completed_before_fence = true; if (completedAt) u.completed_at = completedAt; await this.ctx.storage.put('uploads', this.uploads); }
    await this.leases.r2Port().release(RUN, uploadId, completed, completedAt);
  }
  /** This object as its own R2RunPort, for guardedComplete inside it. */
  get r2Self(): R2RunPort {
    return { fence: async () => this.r2Fence(), uploads: async () => this.r2Uploads(), acquire: async (_, id) => this.r2Acquire(id), release: async (_, id, done, at) => this.r2Release(id, done, at) };
  }
  /**
   * Called by the finalize consumer. seams: guardedComplete (refused once fenced; records when
   * complete() returned). hand-written: flag check, then complete(). flag-only: plain complete().
   */
  async finalize(uploadId: string) {
    const u = this.uploads.find(x => x.uploadId === uploadId);
    if (!u) return { ok: false, why: 'unknown upload' };
    const arm = this.cfg?.arm, hold = this.cfg?.r2.completeHoldMs ?? 0;
    let published: () => void = () => {};
    const publishedP = new Promise<{ ok: true; witnessed: true }>(r => { published = () => r({ ok: true, witnessed: true }); });
    const complete = async () => {
      const o = await this.env.BUCKET.resumeMultipartUpload(u.key, uploadId).complete(u.parts);
      // v4 knob: the object is published; its result is not recorded yet (a restart here loses it).
      if (hold) { this.ev('r2_complete', { where: 'do' }); published(); await sleep(hold); }
      return o;
    };
    const work = this.finalizeWith(u, uploadId, arm, complete);
    if (!hold) return work;
    this.ctx.waitUntil(work);
    return Promise.race([publishedP, work]);
  }
  async finalizeWith(u: Upload, uploadId: string, arm: string | undefined, complete: () => Promise<R2Object>) {
    try {
      if (arm === 'seams') {
        const r = await guardedComplete(this.r2Self, this.cfg!.run, uploadId, complete);
        return r.refused ? { ok: false, why: 'fenced' } : { ok: true, witnessed: !!this.cfg?.r2.completeHoldMs };
      }
      if (arm === 'hand-written' && this.handStopped) return { ok: false, why: 'stopped' };
      await complete();
      u.completed = true; u.completed_at = Date.now(); await this.ctx.storage.put('uploads', this.uploads);
      return { ok: true, witnessed: !!this.cfg?.r2.completeHoldMs };
    } catch (e) { return { ok: false, why: String(e).slice(0, 160) }; }
  }
  // ai port
  async aiCancel() { await this.fence(); return { ok: true }; }
  async aiInventory() { return this.ai.inventory(); }
  // resources (no alarms or sockets in this lane)
  async cancelResources() { return { ok: true }; }
  async resourceInventory() { return { alarm_scheduled: false, sockets: [], rpc_sessions: 0 }; }

  // ---------------------------------------------------------------- harness (TEST_HOOKS only)
  async inventory() {
    const r2 = [];
    for (const u of this.uploads) {
      let live: boolean | 'unknown' = 'unknown';
      try { live = u.completed ? false : await uploadLive(this.env.BUCKET, u.key, u.uploadId); } catch {}
      r2.push({ key: u.key, uploadId: u.uploadId, parts: u.parts.length, object: (await this.env.BUCKET.head(u.key)) !== null, live, completed: !!u.completed });
    }
    const ai = this.cfg?.arm === 'hand-written' ? { fenced: this.handStopped, open: this.handModel ? 1 : 0, refused_after_fence: 0 } : this.ai.inventory();
    return { arm: this.cfg?.arm ?? null, fenced_at: this.fencedAt || null, platform_stopped: this.flagStopped, hand_stopped: this.handStopped, ai, q_held: (await this.leases.leases(RUN)).held, r2 };
  }
  /** v4 restart-mid-effect: abort this object (as an eviction or a deploy would). The next call constructs a new instance from storage. */
  async restart() {
    await witness(this.env.WITNESS_URL, this.cfg?.run ?? '', 'do_restart');
    this.ctx.abort('restart (test hook)');
  }
  async cleanup() {
    for (const u of this.uploads) {
      await this.env.BUCKET.delete(u.key).catch(() => {});
      await this.env.BUCKET.resumeMultipartUpload(u.key, u.uploadId).abort().catch(() => {});
    }
    return { ok: true };
  }
}
