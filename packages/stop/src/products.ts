// Product adapters: inventory / cancel / confirm for platform products whose work outlives
// the code that started it. Each adapter is a `ProductAdapter` that `reconcile()` checks as one
// receipt component (see `StopEnvironment.products`). Adapters talk to small ports, so the
// storage and binding choices stay in the integration.
import type { CompletedEffect } from './index.js';

export interface ProductConfirmation {
    ok: boolean;
    /** Effects that legitimately completed during the stop (disclosed, not undone). */
    completed?: CompletedEffect[];
    /** Human-readable reasons when not confirmed. */
    open?: string[];
}
export interface ProductAdapter<I = unknown> {
    /** Receipt component name. Must not collide with workflow, timers, outside or effects. */
    name: string;
    cancel(runId: string, signal: AbortSignal): Promise<{ ok: boolean }>;
    inventory(runId: string, signal: AbortSignal): Promise<I>;
    /**
     * `stopRequestedAt` (ms epoch; the first stop request, `Intent.started`) lets an adapter
     * disclose only effects that completed after the stop was asked for. Undefined when the
     * adapter is used on its own: then every effect it cannot place before the stop is disclosed.
     */
    confirm(inventory: I, stopRequestedAt?: number): ProductConfirmation;
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason ?? Error('aborted'));
    const t = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(signal.reason ?? Error('aborted')); };
    signal.addEventListener('abort', onAbort, { once: true });
});

/**
 * Cancel once, then re-observe until confirmed or the signal ends. Work that was already
 * inside a lease when the fence went up (an effect mid-commit) can drain within the bound;
 * anything else leaves the component unresolved, and recovery tries again later.
 */
export async function settleProduct(p: ProductAdapter, runId: string, signal: AbortSignal, stopRequestedAt?: number, pollMs = 50): Promise<ProductConfirmation> {
    let ack: { ok: boolean } | undefined, c: ProductConfirmation | undefined, err: unknown;
    for (;;) {
        // A failed cancel or inventory call (for example while the run's Durable Object restarts) is
        // retried until the signal ends; the last error is kept as the reason.
        try {
            if (!ack) ack = await p.cancel(runId, signal);
            c = p.confirm(await p.inventory(runId, signal), stopRequestedAt);
            err = undefined;
            if (c.ok && ack.ok) return c;
            if (!ack.ok) return { ...c, ok: false, open: [...(c.open ?? []), 'cancel not acknowledged'] };
        } catch (e) { err = e; }
        try { await sleep(pollMs, signal); } catch {
            if (err === undefined) return c!;
            if (!c) throw err;
            return { ...c, ok: false, open: [...(c.open ?? []), `observation failed: ${String(err).slice(0, 160)}`] };
        }
    }
}

// ---------------------------------------------------------------- Queues
// Messages already sent keep being delivered and retried; a queue has no per-message recall.
// Cancel is a consumer-side fence: every delivery for a fenced run is acked and dropped before
// any effect. The fence and the leases must live in one linearizable store (e.g. the run's
// Durable Object): the consumer takes a lease (refused once fenced) immediately before each
// effect and releases it after; cancel sets the fence and then reads the leases. If cancel saw
// no lease, any later lease attempt saw the fence.
// An un-fenced consumer (one that does not call `guardedEffect`) cannot be covered.
// Op ids should be unique per attempt (e.g. `<message id>#<attempt>`). The reused-op-id protection below
// covers sequential attempts only; concurrent attempts sharing an op id are not told apart.
//: the ledger, the leases and the
// disclosure are keyed by op id. A reused op id is still safe for "in flight" when the port reports
// `held_at` (a held lease counts as landed only by a ledger record at or after its own grant time), but
// the disclosure then cannot tell the attempts apart.

export interface QueueFencePort {
    /** Durably fence the run; idempotent; returns the first fence time. */
    fence(runId: string): Promise<{ fenced_at: number }>;
    /**
     * Leases currently held, and op ids whose lease was granted before the fence. `held_at` (optional):
     * when each held lease was granted (ms epoch, same clock as the ledger's `at`); without it a held
     * lease is always in flight until it is released.
     */
    leases(runId: string): Promise<{ fenced: boolean; held: string[]; granted_before_fence: string[]; held_at?: Record<string, number> }>;
    /** Take a lease for one effect; null when the run is fenced. Use an op id unique per attempt (see above). */
    acquire(runId: string, opId: string): Promise<{ lease: string } | null>;
    release(runId: string, opId: string): Promise<void>;
}
export interface EffectLedgerPort {
    /**
     * Every effect the outside world recorded for this run (main queue, retries and DLQ). `at` is
     * when the outside world recorded it (ms epoch, same clock as the stop request); an effect
     * without `at` is always disclosed.
     */
    effects(runId: string, signal: AbortSignal): Promise<{ op_id: string; at?: number }[]>;
}
export interface QueueInventory {
    fenced: boolean;
    held: string[];
    granted_before_fence: string[];
    held_at?: Record<string, number>;
    effects: { op_id: string; at?: number }[];
}
export function queueAdapter(fence: QueueFencePort, ledger: EffectLedgerPort, name = 'queue'): ProductAdapter<QueueInventory> {
    return {
        name,
        async cancel(runId) { await fence.fence(runId); return { ok: true }; },
        async inventory(runId, signal) {
            const l = await fence.leases(runId);
            return { ...l, effects: await ledger.effects(runId, signal) };
        },
        confirm(i, stopRequestedAt) {
            const before = new Set(i.granted_before_fence);
            // An effect recorded before the stop was requested is ordinary work, not something
            // that completed during the stop; it is neither open nor disclosed.
            const duringStop = (e: { at?: number }) => stopRequestedAt === undefined || e.at === undefined || e.at >= stopRequestedAt;
            const unexplained = i.effects.filter(e => !before.has(e.op_id));
            // A held lease whose own effect the ledger already recorded has landed; only its release is
            // missing (e.g. the consumer or the Durable Object died after the effect). It is not in flight.
            // "Its own": a record at or after the lease's grant time. A record of an earlier attempt with
            // the same op id does not count (review), nor does a record without `at`, nor any record
            // when the port gives no grant time.
            const landed = (op: string) => {
                const t = i.held_at?.[op];
                return t !== undefined && i.effects.some(e => e.op_id === op && e.at !== undefined && e.at >= t);
            };
            const open = [
                ...(!i.fenced ? ['consumer fence not set'] : []),
                ...i.held.filter(op => !landed(op)).map(op => `effect in flight: ${op}`),
                ...unexplained.map(e => `effect without a pre-fence lease: ${e.op_id}`),
            ];
            return {
                ok: open.length === 0,
                completed: i.effects.filter(e => before.has(e.op_id) && duringStop(e)).map(e => ({ id: e.op_id, description: 'Queue message effect completed (lease taken before the fence)' })),
                ...(open.length ? { open } : {}),
            };
        },
    };
}
/** Consumer side: run `effect` only under a lease; returns `dropped` when the run is fenced. */
export async function guardedEffect<T>(fence: QueueFencePort, runId: string, opId: string, effect: () => Promise<T>): Promise<{ dropped: true } | { dropped: false; value: T }> {
    const lease = await fence.acquire(runId, opId);
    if (!lease) return { dropped: true };
    try { return { dropped: false, value: await effect() }; }
    finally { await fence.release(runId, opId); }
}

// ---------------------------------------------------------------- R2 multipart
// An unfinished multipart upload lingers (up to 7 days on R2) and a late complete() can publish
// the object. Cancel = fence complete() for the run, then abort() every upload the run opened.
// Confirm = no object at each key and the upload is gone (NoSuchUpload).
// `completed_during_stop` lists an upload only when its complete() began before the fence and
// returned at or after the stop request (`completed_at`, recorded by the integration).

export interface R2UploadRecord {
    key: string; uploadId: string; completed_before_fence?: boolean;
    /**
     * When complete() returned (ms epoch, same clock as the stop request). R2 records no completion
     * time the Workers API can read, so the integration records it (`guardedComplete` passes it to
     * `release`). Without it, a pre-fence completion is always disclosed.
     */
    completed_at?: number;
    /** `DurableRunLeases`: the id of the intent this record replaced (to recognise a stale intent). */
    intent_id?: string;
}
/**
 * An upload the run is creating: recorded durably before createMultipartUpload() and cleared when
 * the upload id is recorded. While it exists the run may own an upload nobody has an id for.
 */
export interface R2UploadIntent { key: string; at: number; /** Set by `DurableRunLeases`. */ id?: string }
export interface R2RunPort {
    /** Fence completion for the run (durable); returns uploads the run opened. */
    fence(runId: string): Promise<R2UploadRecord[]>;
    /** `intents`: creates begun and not yet recorded (optional; an integration without them cannot see a create in flight). */
    uploads(runId: string): Promise<{ fenced: boolean; completing: string[]; uploads: R2UploadRecord[]; intents?: R2UploadIntent[] }>;
    acquire(runId: string, uploadId: string): Promise<boolean>;
    /** `completedAt`: when complete() returned; store it on the upload record as `completed_at`. */
    release(runId: string, uploadId: string, completed: boolean, completedAt?: number): Promise<void>;
}
export interface R2BucketLike {
    head(key: string): Promise<unknown | null>;
    resumeMultipartUpload(key: string, uploadId: string): {
        abort(): Promise<void>;
        uploadPart(n: number, value: string | ArrayBuffer | ArrayBufferView): Promise<unknown>;
    };
}
const NO_SUCH_UPLOAD = /10024|NoSuchUpload|multipart upload does not exist/i;
/**
 * Is the upload still open? R2 has no "get upload" call in the Workers API, so this writes a
 * 1-byte part at part number 10000; only an explicit complete() listing that part would use it.
 */
export async function uploadLive(bucket: R2BucketLike, key: string, uploadId: string): Promise<boolean> {
    try { await bucket.resumeMultipartUpload(key, uploadId).uploadPart(10000, 'x'); return true; }
    catch (e) { if (NO_SUCH_UPLOAD.test(String(e))) return false; throw e; }
}
export interface R2Inventory {
    fenced: boolean;
    completing: string[];
    /** `object_at`: the object's `uploaded` time from head(), when the bucket returns one (ms epoch). */
    uploads: (R2UploadRecord & { object: boolean; live: boolean; object_at?: number })[];
    /** With `listUploads`: per intent, uploads open at its key that the run has no record of, and when that was observed. */
    intents?: (R2UploadIntent & { unknown_open?: number; observed_at?: number })[];
}
export interface R2AdapterOptions {
    /**
     * List open multipart uploads at a key. The R2 Workers binding has no such call (the S3 API has
     * ListMultipartUploads); miniflare has none either. When given, cancel() aborts every upload at an
     * intent's key that the run has no record of, which closes a create whose id was never recorded.
     * Keys must then belong to one run.
     */
    listUploads?(key: string): Promise<{ key: string; uploadId: string }[]>;
    /**
     * With `listUploads`: an intent older than this with no unknown upload open at its key is treated
     * as ended (the create failed, or its upload was aborted). Default 60 s. Without `listUploads` an
     * intent stays open: nothing the binding offers can show whether its create succeeded.
     */
    intentGraceMs?: number;
}
export function r2MultipartAdapter(port: R2RunPort, bucket: R2BucketLike, name = 'r2_multipart', opts: R2AdapterOptions = {}): ProductAdapter<R2Inventory> {
    const abort = async (key: string, uploadId: string) => {
        try { await bucket.resumeMultipartUpload(key, uploadId).abort(); }
        catch (e) { if (!NO_SUCH_UPLOAD.test(String(e))) throw e; }
    };
    return {
        name,
        async cancel(runId) {
            const ups = await port.fence(runId);
            for (const u of ups) if (!u.completed_before_fence) await abort(u.key, u.uploadId);
            if (opts.listUploads) {
                const known = new Set(ups.map(u => u.uploadId));
                for (const it of (await port.uploads(runId)).intents ?? [])
                    for (const x of await opts.listUploads(it.key)) if (!known.has(x.uploadId)) await abort(x.key, x.uploadId);
            }
            return { ok: true };
        },
        async inventory(runId) {
            const s = await port.uploads(runId);
            const uploads = [];
            for (const u of s.uploads) {
                const o = await bucket.head(u.key) as { uploaded?: Date } | null;
                const at = o?.uploaded instanceof Date ? o.uploaded.getTime() : undefined;
                uploads.push({ ...u, object: o !== null, ...(at !== undefined ? { object_at: at } : {}), live: u.completed_before_fence ? false : await uploadLive(bucket, u.key, u.uploadId) });
            }
            let intents: R2Inventory['intents'] = s.intents;
            if (intents && opts.listUploads) {
                const known = new Set(s.uploads.map(u => u.uploadId)), listed = [];
                for (const it of intents) listed.push({ ...it, unknown_open: (await opts.listUploads(it.key)).filter(x => !known.has(x.uploadId)).length, observed_at: Date.now() });
                intents = listed;
            }
            return { fenced: s.fenced, completing: s.completing, uploads, ...(intents ? { intents } : {}) };
        },
        confirm(i, stopRequestedAt) {
            // Same rule as the queue adapter: an upload completed before the stop was requested is
            // ordinary work, not something that completed during the stop.
            const duringStop = (u: R2UploadRecord) => stopRequestedAt === undefined || u.completed_at === undefined || u.completed_at >= stopRequestedAt;
            // A complete() lease is only granted before the fence, so its upload's complete began before
            // the fence. Once the upload is gone the call has ended, whether or not its release was
            // recorded (the Durable Object may have restarted mid-call): an object at the key is then a
            // completion during the stop, no object means the abort won.
            const completing = new Set(i.completing);
            const byId = new Map(i.uploads.map(u => [u.uploadId, u]));
            const preFence = (u: R2UploadRecord) => !!u.completed_before_fence || completing.has(u.uploadId);
            const ended = (u: R2Inventory['uploads'][number]) => completing.has(u.uploadId) && !u.completed_before_fence && !u.live;
            const open = [
                ...(!i.fenced ? ['complete() not fenced'] : []),
                ...i.completing.filter(id => byId.get(id)?.live !== false).map(id => `complete() in flight: ${id}`),
                ...(i.intents ?? []).filter(t => !(t.unknown_open === 0 && t.observed_at !== undefined && t.observed_at - t.at >= (opts.intentGraceMs ?? 60_000)))
                    .map(t => `upload being created, no upload id recorded yet: ${t.key}`),
                ...i.uploads.filter(u => !preFence(u) && u.live).map(u => `upload still open: ${u.key}`),
                ...i.uploads.filter(u => !preFence(u) && u.object).map(u => `object published without a pre-fence complete: ${u.key}`),
            ];
            return {
                ok: open.length === 0,
                completed: [
                    ...i.uploads.filter(u => u.completed_before_fence && duringStop(u)).map(u => ({ id: `r2:${u.key}`, description: 'Multipart upload completed during the stop (complete() began before the fence; object published)' })),
                    // The end was not recorded, so its time is the object's `uploaded` time from R2 when there is one
                    // (R2's clock, not the Worker's); without it the upload is disclosed.
                    ...i.uploads.filter(u => ended(u) && u.object && duringStop({ ...u, completed_at: u.object_at })).map(u => ({ id: `r2:${u.key}`, description: 'Multipart upload completed; complete() began before the fence and its end was not recorded (object published)' })),
                ],
                ...(open.length ? { open } : {}),
            };
        },
    };
}
/** Completion side: complete() only while the run is not fenced. */
export async function guardedComplete<T>(port: R2RunPort, runId: string, uploadId: string, complete: () => Promise<T>): Promise<{ refused: true } | { refused: false; value: T }> {
    if (!(await port.acquire(runId, uploadId))) return { refused: true };
    let ok = false, at: number | undefined;
    try { const value = await complete(); ok = true; at = Date.now(); return { refused: false, value }; }
    finally { await port.release(runId, uploadId, ok, at); }
}

// ---------------------------------------------------------------- Durable leases
// The run fence, queue leases, R2 complete() leases, upload records and upload intents, kept in
// Durable Object storage (the KV API; it works on SQLite-backed objects) instead of memory, so an
// effect in flight when the object restarts is still visible to confirm() afterwards.
//   - Each lease is written (and the write awaited) before the effect starts, and deleted when it ends.
//     A queue lease's `held` and `granted` keys are written in one multi-key put (atomic in Durable
//     Object storage), so a crash cannot leave one without the other.
//   - Atomicity PRECONDITION: the grant-or-refuse guarantee holds only when `storage` is the Durable
//     Object's own `ctx.storage` and these methods are called from inside that object. There the input
//     gate holds other events while a storage call is pending, and acquire() does nothing but storage
//     calls between reading the fence and writing the lease, so a lease is granted before the fence or
//     refused after it, as with the in-memory ports. With any other `DurableStorageLike` (one that
//     yields to other callers between calls) a lease can be granted that a concurrent cancel did not see.
//   - A lease whose release never comes (the consumer died after the effect) is resolved by the
//     adapters from observation: the queue adapter when the ledger records an effect for the op id at
//     or after the lease's grant time, the R2 adapter when the upload is gone. A queue lease older than
//     `leaseTtlMs` with no such record is dropped (the consumer invocation that held it has ended); set
//     it to at least the longest effect.
//   - Each upload intent has a random id, and the upload record keeps the id of the intent it replaced
//     (`intent_id`), so an intent whose delete was lost (crash between recording the upload and
//     deleting the intent) is ignored instead of holding the receipt at `stopping`.

/**
 * The Durable Object storage KV API subset `DurableRunLeases` uses. Pass the object's own `ctx.storage`
 * and call from inside the object: the lease guarantee depends on its input gate (see above).
 * The multi-key `put(entries)` must be atomic, as it is in Durable Object storage.
 */
export interface DurableStorageLike {
    get<T = unknown>(key: string): Promise<T | undefined>;
    put<T>(key: string, value: T): Promise<void>;
    put<T>(entries: Record<string, T>): Promise<void>;
    delete(key: string): Promise<boolean>;
    list<T = unknown>(options: { prefix: string }): Promise<Map<string, T>>;
}
export interface DurableRunLeasesOptions {
    /** Storage key prefix (default `seams:`). */
    prefix?: string;
    /** Queue lease lifetime without a release (default 15 min, the Queues consumer wall-time limit). */
    leaseTtlMs?: number;
    now?: () => number;
}
export class DurableRunLeases {
    #s: DurableStorageLike; #p: string; #ttl: number; #now: () => number;
    constructor(storage: DurableStorageLike, opts: DurableRunLeasesOptions = {}) {
        this.#s = storage; this.#p = opts.prefix ?? 'seams:'; this.#ttl = opts.leaseTtlMs ?? 15 * 60_000; this.#now = opts.now ?? Date.now;
    }
    #k(run: string, ...parts: string[]) { return `${this.#p}${run}:${parts.join(':')}`; }
    async #values<T>(run: string, ...parts: string[]): Promise<T[]> { return [...(await this.#s.list<T>({ prefix: this.#k(run, ...parts) + ':' })).values()]; }
    async fencedAt(run: string): Promise<number> { return (await this.#s.get<number>(this.#k(run, 'fence'))) ?? 0; }
    /** Durably fence the run; idempotent; the first time is kept. */
    async fence(run: string): Promise<{ fenced_at: number }> {
        let f = await this.fencedAt(run);
        if (!f) { f = this.#now(); await this.#s.put(this.#k(run, 'fence'), f); }
        return { fenced_at: f };
    }
    // queue
    async acquire(run: string, op: string): Promise<{ lease: string } | null> {
        if (await this.fencedAt(run)) return null;
        const at = this.#now();
        // One atomic multi-key put: a crash cannot leave `held` without `granted` (a phantom effect in
        // flight until the TTL) or `granted` without `held`.
        await this.#s.put({ [this.#k(run, 'q', 'held', op)]: { op, at }, [this.#k(run, 'q', 'granted', op)]: { op, at } });
        return { lease: op };
    }
    async release(run: string, op: string): Promise<void> { await this.#s.delete(this.#k(run, 'q', 'held', op)); }
    async leases(run: string): Promise<{ fenced: boolean; held: string[]; granted_before_fence: string[]; held_at: Record<string, number> }> {
        const now = this.#now();
        const live = (await this.#values<{ op: string; at: number }>(run, 'q', 'held')).filter(l => now - l.at < this.#ttl);
        const granted = (await this.#values<{ op: string }>(run, 'q', 'granted')).map(l => l.op);
        return { fenced: (await this.fencedAt(run)) > 0, held: live.map(l => l.op), granted_before_fence: granted, held_at: Object.fromEntries(live.map(l => [l.op, l.at])) };
    }
    queuePort(): QueueFencePort {
        return { fence: r => this.fence(r), leases: r => this.leases(r), acquire: (r, op) => this.acquire(r, op), release: (r, op) => this.release(r, op) };
    }
    // r2
    /** Before createMultipartUpload(): record the intent. False (create nothing) when the run is fenced. */
    async intendUpload(run: string, key: string): Promise<boolean> {
        if (await this.fencedAt(run)) return false;
        await this.#s.put(this.#k(run, 'r2', 'intent', key), { key, at: this.#now(), id: crypto.randomUUID() } satisfies R2UploadIntent);
        return true;
    }
    /**
     * After createMultipartUpload() returned: record the upload and clear the intent. `fenced: true`
     * means a stop landed during the create and may not have seen this upload: abort it now.
     */
    async uploadCreated(run: string, key: string, uploadId: string): Promise<{ fenced: boolean }> {
        // The record keeps the intent's id, so if the delete below is lost (crash) the stale intent is
        // recognised as this create's and ignored instead of holding the receipt at `stopping`.
        const intent = await this.#s.get<R2UploadIntent>(this.#k(run, 'r2', 'intent', key));
        await this.#s.put(this.#k(run, 'r2', 'up', uploadId), { key, uploadId, ...(intent?.id ? { intent_id: intent.id } : {}) } satisfies R2UploadRecord);
        await this.#s.delete(this.#k(run, 'r2', 'intent', key));
        return { fenced: (await this.fencedAt(run)) > 0 };
    }
    /** createMultipartUpload() failed: nothing was created. */
    async createFailed(run: string, key: string): Promise<void> { await this.#s.delete(this.#k(run, 'r2', 'intent', key)); }
    async uploadRecords(run: string): Promise<R2UploadRecord[]> { return this.#values<R2UploadRecord>(run, 'r2', 'up'); }
    r2Port(): R2RunPort {
        return {
            fence: async r => { await this.fence(r); return this.uploadRecords(r); },
            uploads: async r => {
                const uploads = await this.uploadRecords(r);
                // An intent an upload record already consumed (same intent id) is stale: its delete was lost.
                const intents = (await this.#values<R2UploadIntent>(r, 'r2', 'intent')).filter(t => !(t.id && uploads.some(u => u.intent_id === t.id)));
                return {
                    fenced: (await this.fencedAt(r)) > 0,
                    completing: (await this.#values<{ uploadId: string }>(r, 'r2', 'completing')).map(c => c.uploadId),
                    uploads,
                    intents,
                };
            },
            acquire: async (r, id) => {
                if (await this.fencedAt(r)) return false;
                await this.#s.put(this.#k(r, 'r2', 'completing', id), { uploadId: id, at: this.#now() });
                return true;
            },
            release: async (r, id, completed, completedAt) => {
                if (completed) {
                    const u = await this.#s.get<R2UploadRecord>(this.#k(r, 'r2', 'up', id));
                    if (u) await this.#s.put(this.#k(r, 'r2', 'up', id), { ...u, completed_before_fence: true, ...(completedAt ? { completed_at: completedAt } : {}) });
                }
                await this.#s.delete(this.#k(r, 'r2', 'completing', id));
            },
        };
    }
}

// ---------------------------------------------------------------- AI calls outside a Think turn
// Cancel = abort the call's signal and cancel the stream from the consumer side (the provider
// connection closes even if the provider ignores the signal). Confirm = model calls fenced and no
// call still open. "No token after the stop" is the witness's claim, not the adapter's: the
// adapter cannot see a sink written without `deliver()`; `refused_after_fence` only counts tokens
// that `deliver()` turned away.

export interface AiCallInventory { fenced: boolean; open: number; refused_after_fence: number }
export interface AiCallPort {
    cancel(runId: string): Promise<{ ok: boolean }>;
    inventory(runId: string): Promise<AiCallInventory>;
}
export function aiCallAdapter(port: AiCallPort, name = 'ai_call'): ProductAdapter<AiCallInventory> {
    return {
        name,
        cancel: (runId) => port.cancel(runId),
        inventory: (runId) => port.inventory(runId),
        confirm(i) {
            const open = [
                ...(!i.fenced ? ['model calls not fenced'] : []),
                ...(i.open > 0 ? [`${i.open} model call(s) still open`] : []),
            ];
            return { ok: open.length === 0, ...(open.length ? { open } : {}) };
        },
    };
}

/**
 * In-memory registry for model calls in one isolate (e.g. the run's Durable Object). Persist the
 * fence yourself and call `fence()` again after a restart; open calls do not survive a restart.
 */
export class AiCallRegistry {
    fenced = false;
    refusedAfterFence = 0;
    #open = new Map<number, { ctl: AbortController; readers: Set<ReadableStreamDefaultReader<unknown>> }>();
    #seq = 0;
    get open() { return this.#open.size; }
    /** Start a call: throws when fenced. Pass `signal` to fetch(); wrap the body with `stream()`. */
    begin(): { signal: AbortSignal; stream<T>(s: ReadableStream<T>): ReadableStream<T>; end(): void } {
        if (this.fenced) throw Error('stopped: model calls are fenced');
        const id = ++this.#seq, ctl = new AbortController(), readers = new Set<ReadableStreamDefaultReader<unknown>>();
        this.#open.set(id, { ctl, readers });
        const reg = this;
        return {
            signal: ctl.signal,
            end: () => { reg.#open.delete(id); },
            stream<T>(s: ReadableStream<T>): ReadableStream<T> {
                const reader = s.getReader();
                readers.add(reader as ReadableStreamDefaultReader<unknown>);
                return new ReadableStream<T>({
                    async pull(controller) {
                        try {
                            const r = await reader.read();
                            if (reg.fenced) { await reader.cancel('stopped').catch(() => {}); reg.#open.delete(id); controller.error(Error('stopped')); return; }
                            if (r.done) { reg.#open.delete(id); controller.close(); } else controller.enqueue(r.value);
                        } catch (e) { reg.#open.delete(id); controller.error(e); }
                    },
                    async cancel(reason) { reg.#open.delete(id); await reader.cancel(reason).catch(() => {}); },
                });
            },
        };
    }
    /** Call before handing each token to a sink; false (and counted) once fenced. */
    deliver(): boolean {
        if (this.fenced) { this.refusedAfterFence++; return false; }
        return true;
    }
    async fence(): Promise<{ ok: boolean }> {
        this.fenced = true;
        const all = [...this.#open.values()];
        for (const c of all) c.ctl.abort(Error('stopped'));
        await Promise.all(all.flatMap(c => [...c.readers].map(r => r.cancel('stopped').catch(() => {}))));
        this.#open.clear();
        return { ok: true };
    }
    inventory(): AiCallInventory { return { fenced: this.fenced, open: this.#open.size, refused_after_fence: this.refusedAfterFence }; }
}
