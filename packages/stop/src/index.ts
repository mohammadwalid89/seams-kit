import { record, type TelemetryEnv } from '@seams/telemetry';
import { settleProduct, type ProductAdapter } from './products.js';
export * from './products.js';
export type Verdict = 'stopped' | 'stopping' | 'no_run_yet' | 'already_finished';
export interface CompletedEffect {
    id: string;
    description: string;
}
export interface RevertOption {
    id: string;
    description: string;
    automatic: boolean;
}
export interface SeatRelease {
    event_id: string;
    hold_id: string;
    seat_ids: number[];
    released_at: string;
    availability_before: number;
    availability_after: number;
}
export interface Receipt {
    runId: string;
    outsideKey?: string;
    verdict: Verdict;
    state: Verdict;
    completed_during_stop: CompletedEffect[];
    revert_options: RevertOption[];
    released_seats?: SeatRelease;
    unresolved: string[];
    recorded_at: string;
    components: Record<string, {
        ok: boolean;
        error?: string;
    }>;
    block?: {
        blocked_until: number;
    };
    /** Per product component: why it is not yet confirmed. */
    product_open?: Record<string, string[]>;
}
export interface Intent {
    runId: string;
    outsideKey?: string;
    started: number;
    alreadyFinished: boolean;
    block?: {
        blocked_until: number;
    };
}
export interface Inventory {
    alarm_scheduled: boolean;
    sockets: {
        readyState: number;
    }[];
    rpc_sessions: number;
}
export interface StopEnvironment extends TelemetryEnv {
    // begin must atomically fence existing runs, or block unknown IDs for 24 hours.
    store: {
        begin(id: string, now: number, until: number): Promise<Intent>;
        save(receipt: Receipt): Promise<void>;
    };
    workflow: {
        status(id: string): Promise<string>;
        terminate(id: string): Promise<void>;
    };
    resources: {
        cancel(id: string): Promise<{
            ok: boolean;
            release?: SeatRelease;
        }>;
        inventory(id: string): Promise<Inventory>;
    };
    outside: {
        cancel(id: string, signal: AbortSignal): Promise<{
            ok: boolean;
            fenced: boolean;
            running: unknown[];
        }>;
        jobs(id: string, signal: AbortSignal): Promise<{
            job_id: string;
            state: string;
            ended_at?: number;
        }[]>;
    };
    recovery: {
        schedule(id: string): Promise<void>;
    };
    /** Optional product adapters (Queues, R2 multipart, AI calls...). Each is one receipt component. */
    products?: ProductAdapter<any>[];
    effects?: (id: string, since: number, outsideKey?: string) => Promise<{
        completed_during_stop: CompletedEffect[];
        revert_options: RevertOption[];
    }>;
}
export interface StopOptions {
    signal?: AbortSignal;
    timeoutMs?: number;
}
const terminal = (s: string) => ['complete', 'terminated', 'errored'].includes(s);
export function verdictFor(confirmed: boolean, intent: Intent): Verdict {
    return !confirmed ? 'stopping' : intent.block ? 'no_run_yet' : intent.alreadyFinished ? 'already_finished' : 'stopped';
}
async function bounded<T>(fn: () => Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abort: (() => void) | undefined;
    try {
        return await Promise.race([Promise.resolve().then(fn), new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(Error('confirmation timeout')), ms);
                abort = () => reject(Error('stop observation aborted'));
                if (signal?.aborted)
                    abort();
                else
                    signal?.addEventListener('abort', abort, { once: true });
            })]);
    }
    finally {
        if (timer !== undefined)
            clearTimeout(timer);
        if (abort)
            signal?.removeEventListener('abort', abort);
    }
}
export async function stop(env: StopEnvironment, runId: string, opts: StopOptions = {}): Promise<Receipt> {
    const now = Date.now();
    const intent = await env.store.begin(runId, now, now + 86400000);
    // Scheduling is durable and precedes reconciliation remote calls.
    await env.recovery.schedule(runId);
    const receipt = await reconcile(env, intent, opts);
    record(env, {operation: 'stop', family: 'cycle', verdict: receipt.verdict, duration_ms: Date.now() - now, components: {workflow: receipt.components.workflow?.ok, timers: receipt.components.timers?.ok, outside: receipt.components.outside?.ok}});
    return receipt;
}
export async function reconcile(env: StopEnvironment, intent: Intent, opts: StopOptions = {}): Promise<Receipt> {
    const { runId } = intent, key = intent.outsideKey ?? runId, ms = opts.timeoutMs ?? 1500, components: Receipt['components'] = {};
    let releasedSeats: SeatRelease | undefined;
    const productCompleted: CompletedEffect[] = [], productOpen: Record<string, string[]> = {};
    const check = async (name: string, fn: () => Promise<boolean>) => {
        try {
            components[name] = { ok: await bounded(fn, ms, opts.signal) };
        }
        catch (e) {
            components[name] = { ok: false, error: String(e) };
        }
    };
    await Promise.all([
        check('workflow', async () => {
            if (intent.block)
                return true;
            const before = await env.workflow.status(runId);
            if (!terminal(before))
                await env.workflow.terminate(runId);
            return terminal(await env.workflow.status(runId));
        }),
        check('timers', async () => {
            const ack = await env.resources.cancel(runId);
            releasedSeats = ack.release;
            const i = await env.resources.inventory(runId);
            return ack.ok === true && i.alarm_scheduled === false && i.rpc_sessions === 0 && i.sockets.every(s => s.readyState === 3);
        }),
        check('outside', async () => {
            const signal = AbortSignal.timeout(ms);
            const ack = await env.outside.cancel(key, signal);
            const jobs = await env.outside.jobs(key, signal);
            return ack.ok === true && ack.fenced === true && Array.isArray(ack.running) && ack.running.length === 0 && jobs.every(j => j.state === 'done' || j.state === 'cancelled');
        }),
        ...(env.products ?? []).map(p => check(p.name, async () => {
            // Re-observation ends a little before the component bound, so the reason is kept.
            const budget = AbortSignal.timeout(Math.max(1, ms - Math.min(100, Math.floor(ms / 5))));
            const c = await settleProduct(p, runId, opts.signal ? AbortSignal.any([opts.signal, budget]) : budget, intent.started);
            productCompleted.push(...(c.completed ?? []));
            if (!c.ok) productOpen[p.name] = c.open ?? [];
            return c.ok;
        }))
    ]);
    let effects = { completed_during_stop: [] as CompletedEffect[], revert_options: [] as RevertOption[] };
    await check('effects', async () => {
        if (env.effects)
            effects = await env.effects(runId, intent.started, key);
        effects = { ...effects, completed_during_stop: [...effects.completed_during_stop, ...productCompleted] };
        return true;
    });
    const unresolved = Object.keys(components).filter(k => !components[k].ok);
    const verdict = verdictFor(!unresolved.length, intent);
    const receipt: Receipt = {
        runId, outsideKey: key, verdict, state: verdict, ...effects, ...(releasedSeats ? { released_seats: releasedSeats } : {}), unresolved, components, recorded_at: new Date().toISOString(), ...(intent.block ? { block: intent.block } : {}), ...(Object.keys(productOpen).length ? { product_open: productOpen } : {})
    };
    await env.store.save(receipt);
    return receipt;
}
export async function signingHeaders(secret: string, path: string, body: string, ts = String(Date.now()), nonce: string = crypto.randomUUID()): Promise<Record<string, string>> {
    const bytes = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', bytes.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', key, bytes.encode(`POST\n${path}\n${ts}\n${nonce}\n${body}`));
    return {
        'content-type': 'application/json', 'x-ts': ts, 'x-nonce': nonce, 'x-sig': [...new Uint8Array(sig)].map(n => n.toString(16).padStart(2, '0')).join('')
    };
}
export function outsideService(base: string, secret: string, transport: typeof fetch = fetch): StopEnvironment['outside'] {
    return {
        async cancel(id, signal) {
            const path = `/cycles/${encodeURIComponent(id)}/cancel`, body = JSON.stringify({ cycle: id });
            const r = await transport(base + path, {
                method: 'POST', body, signal, headers: secret ? await signingHeaders(secret, path, body) : { 'content-type': 'application/json' }
            });
            if (!r.ok)
                throw Error(`outside cancel ${r.status}`);
            return r.json();
        },
        async jobs(id, signal) {
            const r = await transport(`${base}/jobs-all?cycle=${encodeURIComponent(id)}`, { signal });
            if (!r.ok)
                throw Error(`outside inventory ${r.status}`);
            return r.json();
        }
    };
}

// Generation zero preserves cycle-ID observation in existing integrations.
export function outsideKey(id: string, generation = 0): string {
    if (!Number.isSafeInteger(generation) || generation < 0)
        throw Error('Invalid outside generation');
    return generation === 0 ? id : `${id}~${generation}`;
}
