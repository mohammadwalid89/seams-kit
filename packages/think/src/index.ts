// @seams/think: a stop for @cloudflare/think agents that also covers work the tools start.
// Everything is kept in the agent's own SQLite (ctx.storage.sql). The stop itself is
// @seams/stop's stop()/reconcile(); this file supplies its StopEnvironment for a Think agent:
//   store      -> stop intent, fence and receipt rows in the agent's SQLite
//   resources  -> Think's own chat() signal / cancelChat / cancelSubmission, live model streams, registered schedules
//   workflow   -> every registered Workflow instance
//   outside    -> outsideService() for every registered outside key (and the default service, if configured)
//   recovery   -> agent.schedule() of a retry method (withSeams() adds it)
// Only Think's public API is used: chat, submitMessages, inspectSubmission, cancelChat, cancelSubmission,
// activeTurn, beforeTurn, onChatRecovery, getModel, and the agents schedule API.
import { stop, reconcile, outsideService, type StopEnvironment, type Receipt, type Intent, type CompletedEffect } from '@seams/stop';

export type { Receipt, Verdict, CompletedEffect } from '@seams/stop';

/** Outside work: a job on a service that speaks the seams outside protocol. `key` defaults to the turn id. */
export interface OutsideEffect { kind: 'outside'; key?: string; base?: string; label?: string }
/** A schedule/alarm armed with agent.schedule(); pass its id to handle.started(id). */
export interface ScheduleEffect { kind: 'schedule'; label?: string }
/** A Workflow instance; `binding` is the env binding name, `instanceId` the id passed to create(). */
export interface WorkflowEffect { kind: 'workflow'; binding: string; instanceId: string; label?: string }
export type Effect = OutsideEffect | ScheduleEffect | WorkflowEffect;

export interface EffectHandle {
  /** The turn id (request or submission id) the effect was recorded against. */
  readonly id: string;
  /** The outside key to use for an outside effect (the turn id unless given). */
  readonly key: string;
  /** Call after the effect started; for a schedule pass the schedule id. */
  started(ref?: string): void;
  /** Call when the effect never started (its start threw) or is known to be over. */
  ended(): void;
}

/** A tool's run context: the agent (its active turn is used), or the agent plus an explicit id. */
export type RunCtx = object | { agent: object; id?: string; requestId?: string };

export interface StopThinkOptions {
  /** Default outside service. Every stop fences key = turn id there, even before the turn exists. */
  outside?: { base: string; secret?: string };
  /** Per-component observation bound (ms), as in @seams/stop. Default 1500. */
  timeoutMs?: number;
  /** How long the stop waits for Think to close the turn (ms). Default 1200. */
  settleMs?: number;
  signal?: AbortSignal;
  /** Agent method run by agent.schedule() to retry unfinished stops. Default 'seamsRetryStops' (added by withSeams). */
  retryCallback?: string;
  TELEMETRY?: StopEnvironment['TELEMETRY'];
  OTEL_EXPORT?: StopEnvironment['OTEL_EXPORT'];
}

export class StoppedError extends Error {
  constructor(readonly id: string) { super(`stopped: ${id}`); this.name = 'StoppedError'; }
}

// ---------------------------------------------------------------- internals
type Reader = ReadableStreamDefaultReader<unknown>;
interface Host {
  ctx: { storage: { sql: { exec(q: string, ...b: unknown[]): { toArray(): any[] } } } };
  env: Record<string, any>;
  activeTurn?: { requestId: string };
  chat(m: unknown, cb: unknown, o?: unknown): Promise<void>;
  submitMessages(m: unknown[], o?: Record<string, unknown>): Promise<{ submissionId: string; accepted: boolean; status: string }>;
  inspectSubmission(id: string): Promise<{ status: string; requestId?: string } | null>;
  cancelChat(requestId: string, reason?: string): void;
  cancelSubmission(id: string, reason?: unknown): Promise<unknown>;
  schedule(when: number, callback: string, payload?: unknown): Promise<{ id: string }>;
  cancelSchedule(id: string): Promise<boolean>;
  getSchedules(): { id: string; callback?: string }[];
  [k: string]: any;
}
interface Mem { ready: boolean; controllers: Map<string, AbortController>; open: Map<string, Promise<unknown>>; readers: Map<string, Set<Reader>> }
interface TurnRow { id: string; kind: 'chat' | 'submission' | 'request'; request_id: string | null; state: string; created: number }
interface EffectRow { eid: number; id: string; kind: Effect['kind']; spec: string; ref: string | null; state: string; created: number }
interface StopRow { id: string; started: number; block_until: number | null; already_finished: number; finished: number; attempts: number }

const mems = new WeakMap<object, Mem>();
const PENDING_MS = 30000; // a registered effect with no start/end after this long is treated as never started
const DAY = 86400000;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const terminal = (s: string) => ['complete', 'terminated', 'errored'].includes(s);
const missing = (e: unknown) => /not.?found|does not exist|instance\.not_found/i.test(String(e));

function agentOf(runCtx: RunCtx): { h: Host; id?: string; requestId?: string } {
  const c = runCtx as { agent?: object; id?: string; requestId?: string };
  return c && typeof c === 'object' && 'agent' in c && c.agent ? { h: c.agent as Host, id: c.id, requestId: c.requestId } : { h: runCtx as Host };
}
function mem(h: Host): Mem {
  let m = mems.get(h);
  if (!m) mems.set(h, m = { ready: false, controllers: new Map(), open: new Map(), readers: new Map() });
  return m;
}
function q<T = any>(h: Host, sql: string, ...b: unknown[]): T[] {
  const m = mem(h), s = h.ctx.storage.sql;
  if (!m.ready) {
    s.exec('CREATE TABLE IF NOT EXISTS seams_think_turns(id TEXT PRIMARY KEY, kind TEXT NOT NULL, request_id TEXT, state TEXT NOT NULL, created INTEGER NOT NULL)');
    s.exec('CREATE INDEX IF NOT EXISTS seams_think_turns_rid ON seams_think_turns(request_id)');
    s.exec('CREATE TABLE IF NOT EXISTS seams_think_effects(eid INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, kind TEXT NOT NULL, spec TEXT NOT NULL, ref TEXT, state TEXT NOT NULL, created INTEGER NOT NULL)');
    s.exec('CREATE TABLE IF NOT EXISTS seams_think_stops(id TEXT PRIMARY KEY, started INTEGER NOT NULL, block_until INTEGER, already_finished INTEGER NOT NULL DEFAULT 0, finished INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0)');
    s.exec('CREATE TABLE IF NOT EXISTS seams_think_receipts(id TEXT PRIMARY KEY, body TEXT NOT NULL)');
    m.ready = true;
  }
  return s.exec(sql, ...b).toArray() as T[];
}
const turnById = (h: Host, id: string) => q<TurnRow>(h, 'SELECT * FROM seams_think_turns WHERE id=?', id)[0];
const turnByRequest = (h: Host, rid: string) => q<TurnRow>(h, 'SELECT * FROM seams_think_turns WHERE request_id=? LIMIT 1', rid)[0];
const resolve = (h: Host, idOrRequest: string) => turnById(h, idOrRequest) ?? turnByRequest(h, idOrRequest);
const effectsOf = (h: Host, id: string, kind?: Effect['kind']) =>
  q<EffectRow>(h, `SELECT * FROM seams_think_effects WHERE id=?${kind ? ' AND kind=?' : ''} ORDER BY eid`, ...(kind ? [id, kind] : [id]));

/** True when a stop fenced this id (a request id, submission id or chat turn id). */
export function isStopped(agent: object, idOrRequest: string | undefined): boolean {
  if (!idOrRequest) return false;
  const h = agent as Host, id = resolve(h, idOrRequest)?.id ?? idOrRequest;
  return q(h, 'SELECT 1 FROM seams_think_stops WHERE id=? AND (block_until IS NULL OR block_until>?)', id, Date.now()).length > 0;
}

function admit(h: Host, id: string, kind: TurnRow['kind']) {
  if (isStopped(h, id)) throw new StoppedError(id);
  // An expired pre-request block no longer refuses the id; its old intent and receipt go.
  q(h, 'DELETE FROM seams_think_receipts WHERE id=? AND EXISTS(SELECT 1 FROM seams_think_stops WHERE id=? AND block_until<=?)', id, id, Date.now());
  q(h, 'DELETE FROM seams_think_stops WHERE id=? AND block_until<=?', id, Date.now());
  if (turnById(h, id)) throw Error(`duplicate turn id: ${id}`);
  q(h, 'INSERT INTO seams_think_turns(id,kind,request_id,state,created) VALUES(?,?,NULL,?,?)', id, kind, 'open', Date.now());
}
const bindRequest = (h: Host, id: string, rid: string) => q(h, 'UPDATE seams_think_turns SET request_id=? WHERE id=? AND request_id IS NULL', rid, id);

// ---------------------------------------------------------------- turn entry points
/**
 * Think's chat() under a caller-chosen id. Refused (StoppedError) when a stop for this id came first.
 * The stop aborts it through the chat() signal and cancelChat(requestId).
 */
export function chatTurn(agent: object, id: string, message: unknown, callback: object, options: { signal?: AbortSignal; [k: string]: unknown } = {}): Promise<void> {
  const h = agent as Host, m = mem(h);
  admit(h, id, 'chat');
  const c = new AbortController();
  if (options.signal) { if (options.signal.aborted) c.abort(options.signal.reason); else options.signal.addEventListener('abort', () => c.abort(options.signal!.reason), { once: true }); }
  m.controllers.set(id, c);
  const cb = Object.assign(Object.create(callback), {
    onStart: (e: { requestId: string }) => { bindRequest(h, id, e.requestId); return (callback as any).onStart?.call(callback, e); },
  });
  const p = h.chat(message, cb, { ...options, signal: c.signal }).finally(() => {
    m.open.delete(id); m.controllers.delete(id);
    q(h, "UPDATE seams_think_turns SET state='finished' WHERE id=? AND state='open'", id);
  });
  m.open.set(id, p);
  return p;
}

/** Think's submitMessages() with submissionId = id. Refused (StoppedError) when a stop for this id came first. */
export function submitTurn(agent: object, id: string, messages: unknown[], options: Record<string, unknown> = {}) {
  const h = agent as Host;
  admit(h, id, 'submission');
  return h.submitMessages(messages, { ...options, submissionId: id });
}

/** Call first in beforeTurn: binds Think's request id to the turn id and refuses a stopped turn. */
export async function guardTurn(agent: object, ctx?: { requestId?: string; trigger?: string }): Promise<void> {
  const h = agent as Host, rid = ctx?.requestId ?? h.activeTurn?.requestId;
  let id = rid;
  if (rid) {
    let row: TurnRow | undefined = turnByRequest(h, rid);
    if (!row && ctx?.trigger !== 'submission') {
      row = q<TurnRow>(h, "SELECT * FROM seams_think_turns WHERE kind='chat' AND state='open' AND request_id IS NULL ORDER BY created LIMIT 1")[0];
      if (row && !mem(h).open.has(row.id)) row = undefined;
    }
    // Only a submission turn (or a caller that passes no trigger) can belong to a seamsSubmit row.
    if (!row && (ctx?.trigger === undefined || ctx.trigger === 'submission')) {
      for (const s of q<TurnRow>(h, "SELECT * FROM seams_think_turns WHERE kind='submission' AND request_id IS NULL")) {
        if ((await h.inspectSubmission(s.id))?.requestId === rid) { row = s; break; }
      }
    }
    if (row) { bindRequest(h, row.id, rid); id = row.id; }
  }
  if (id && isStopped(h, id)) throw new StoppedError(id);
}

/**
 * For onChatRecovery: true when the interrupted turn was stopped (then return { continue: false }).
 * Pass Think's recovery context: in Think 0.25.0 its requestId (and recoveryRootRequestId) is the
 * interrupted turn's request id, so only a stop of that turn declines recovery.
 * Without a context the check falls back to the latest turn only, and a stop older than a day is ignored.
 */
export function recoveryStopped(agent: object, ctx?: { requestId?: string; recoveryRootRequestId?: string }): boolean {
  const h = agent as Host;
  const ids = [ctx?.requestId, ctx?.recoveryRootRequestId, h.activeTurn?.requestId].filter((x): x is string => !!x);
  if (ids.length) return ids.some(id => isStopped(h, id));
  const last = q<TurnRow>(h, 'SELECT * FROM seams_think_turns ORDER BY created DESC, rowid DESC LIMIT 1')[0];
  return !!last && q(h, 'SELECT 1 FROM seams_think_stops WHERE id=? AND started>?', last.id, Date.now() - DAY).length > 0 && isStopped(h, last.id);
}

// ---------------------------------------------------------------- effects
/** Record an effect against the turn's id BEFORE starting it. Throws StoppedError if the turn was stopped. */
export function registerEffect(runCtx: RunCtx, effect: Effect): EffectHandle {
  const { h, id: given, requestId } = agentOf(runCtx);
  const rid = requestId ?? h.activeTurn?.requestId;
  // Think re-runs a `recovery: "rerun"` tool before the recovered turn starts, so there may be no active
  // turn: the effect then belongs to the latest open turn (the interrupted one), else the latest turn.
  let id = given ?? (rid ? (turnByRequest(h, rid)?.id ?? rid) : undefined);
  if (!id && !rid) {
    const open = q<TurnRow>(h, "SELECT * FROM seams_think_turns WHERE state='open' ORDER BY created DESC, rowid DESC LIMIT 1")[0];
    const newest = q<TurnRow>(h, 'SELECT * FROM seams_think_turns ORDER BY created DESC, rowid DESC LIMIT 1')[0];
    // A finished stop closes the stopped turn's row, so an older row may be the latest open one. If the newest
    // turn (never older than that open row) was stopped, the re-run belongs to it: refuse rather than attribute it.
    if (newest && (!open || newest.created >= open.created) && isStopped(h, newest.id)) throw new StoppedError(newest.id);
    id = (open ?? newest)?.id;
  }
  if (!id) throw Error('registerEffect: no active or open turn; pass { agent, id }');
  // Check and insert are synchronous: no stop can interleave between them in this object.
  if (isStopped(h, id)) throw new StoppedError(id);
  if (!turnById(h, id)) q(h, 'INSERT INTO seams_think_turns(id,kind,request_id,state,created) VALUES(?,?,?,?,?)', id, 'request', rid ?? null, 'open', Date.now());
  const key = effect.kind === 'outside' ? effect.key ?? id : id;
  const spec = effect.kind === 'outside' ? { ...effect, key } : effect;
  const eid = q<{ eid: number }>(h, 'INSERT INTO seams_think_effects(id,kind,spec,ref,state,created) VALUES(?,?,?,NULL,?,?) RETURNING eid', id, effect.kind, JSON.stringify(spec), 'registered', Date.now())[0].eid;
  return {
    id, key,
    started: (ref?: string) => { q(h, "UPDATE seams_think_effects SET ref=COALESCE(?,ref), state='started' WHERE eid=? AND state='registered'", ref ?? null, eid); },
    ended: () => { q(h, "UPDATE seams_think_effects SET state='ended' WHERE eid=? AND state!='cancelled'", eid); },
  };
}
const inFlight = (e: EffectRow) => e.state === 'registered' && Date.now() - e.created < PENDING_MS;

// ---------------------------------------------------------------- model fence
export interface FenceHost { fenced: boolean; readers: Set<Reader>; ev(kind: string, data?: Record<string, unknown>): void }
interface FenceHooks { fenced(): boolean; track(r: Reader): () => void; ev?(kind: string): void; generate?: boolean }
function wrapModel<M>(model: M, hooks: FenceHooks): M {
  const inner = model as any;
  return {
    specificationVersion: inner.specificationVersion, provider: inner.provider, modelId: inner.modelId, supportedUrls: inner.supportedUrls,
    doGenerate: (o: unknown) => { if (hooks.generate && hooks.fenced()) { hooks.ev?.('model_call_refused'); throw Error('stopped'); } return inner.doGenerate(o); },
    async doStream(options: unknown) {
      if (hooks.fenced()) { hooks.ev?.('model_call_refused'); throw Error('stopped'); }
      const out = await inner.doStream(options);
      const reader = out.stream.getReader() as Reader;
      const done = hooks.track(reader);
      return { ...out, stream: new ReadableStream({
        async pull(controller) {
          try {
            const r = hooks.fenced() ? { done: true as const, value: undefined } : await reader.read();
            if (hooks.fenced()) { done(); await reader.cancel('stopped').catch(() => {}); controller.error(Error('stopped')); return; }
            if (r.done) { done(); controller.close(); } else controller.enqueue(r.value);
          } catch (e) { done(); controller.error(e); }
        },
        async cancel(reason) { done(); await reader.cancel(reason).catch(() => {}); },
      }) };
    },
  } as M;
}
/** Low-level: fence a model on a host flag (no model call after the fence; a live stream is cancelled from our side). */
export function fencedModel<M>(model: M, host: FenceHost): M {
  return wrapModel(model, { fenced: () => host.fenced, track: r => { host.readers.add(r); return () => host.readers.delete(r); }, ev: k => host.ev(k) });
}
/** Fence the agent's model per turn: no model call for a stopped turn, and the stop can cancel its live stream. */
export function fenceModel<M>(agent: object, model: M): M {
  const h = agent as Host;
  if (!model || typeof model !== 'object' || typeof (model as any).doStream !== 'function') return model; // a model id string: not wrapped
  return wrapModel(model, {
    fenced: () => isStopped(h, h.activeTurn?.requestId),
    generate: true,
    track: r => {
      const rid = h.activeTurn?.requestId ?? '', m = mem(h);
      if (!m.readers.has(rid)) m.readers.set(rid, new Set());
      m.readers.get(rid)!.add(r);
      return () => { m.readers.get(rid)?.delete(r); };
    },
  });
}

// ---------------------------------------------------------------- the stop
/** A Workflow adapter for @seams/stop that treats "no instance" as nothing to stop. */
export function workflowAdapter(get: (id: string) => Promise<{ status(): Promise<{ status: string }>; terminate(): Promise<void> }>, beforeStatus?: (id: string) => Promise<void>): StopEnvironment['workflow'] {
  return {
    status: async (id) => {
      if (beforeStatus) await beforeStatus(id);
      try { return (await (await get(id)).status()).status; } catch (e) { if (missing(e)) return 'terminated'; throw e; }
    },
    terminate: async (id) => {
      let wf;
      try { wf = await get(id); } catch (e) { if (missing(e)) return; throw e; }
      try { await wf.terminate(); } catch (e) { if (!terminal((await wf.status()).status)) throw e; }
    },
  };
}

function turnOpen(h: Host, id: string): Promise<boolean> | boolean {
  const row = turnById(h, id);
  if (!row) return false;
  if (mem(h).open.has(id)) return true;
  if (row.request_id && h.activeTurn?.requestId === row.request_id) return true;
  if (row.kind === 'submission') return h.inspectSubmission(id).then(s => {
    const open = !!s && ['pending', 'running'].includes(s.status);
    if (!open && row.state === 'open') q(h, "UPDATE seams_think_turns SET state='finished' WHERE id=? AND state='open'", id);
    return open;
  });
  return false;
}
function readersOf(h: Host, id: string) { const rid = turnById(h, id)?.request_id; return rid ? mem(h).readers.get(rid) : undefined; }
function schedulesLeft(h: Host, id: string): boolean {
  const live = new Set(h.getSchedules().map(s => s.id));
  return effectsOf(h, id, 'schedule').some(e => e.state !== 'cancelled' && e.state !== 'ended' && (e.ref ? live.has(e.ref) : inFlight(e)));
}
async function cancelSchedules(h: Host, id: string) {
  const live = new Set(h.getSchedules().map(s => s.id));
  for (const e of effectsOf(h, id, 'schedule')) if (e.ref && e.state !== 'cancelled' && live.has(e.ref)) {
    await h.cancelSchedule(e.ref);
    q(h, "UPDATE seams_think_effects SET state='cancelled' WHERE eid=?", e.eid);
  }
}
async function wfStatus(h: Host, e: EffectRow): Promise<string> {
  const spec = JSON.parse(e.spec) as WorkflowEffect;
  try { return (await (await h.env[spec.binding].get(spec.instanceId)).status()).status; }
  catch (err) { if (!missing(err)) throw err; return inFlight(q<EffectRow>(h, 'SELECT * FROM seams_think_effects WHERE eid=?', e.eid)[0]) ? 'creating' : 'none'; }
}

function stopEnv(h: Host, opts: StopThinkOptions): StopEnvironment {
  const settleMs = opts.settleMs ?? 1200, cb = opts.retryCallback ?? 'seamsRetryStops';
  const targets = (id: string) => {
    const t = new Map<string, { base: string; key: string }>();
    if (opts.outside) t.set(`${opts.outside.base} ${id}`, { base: opts.outside.base, key: id });
    for (const e of effectsOf(h, id, 'outside')) {
      const s = JSON.parse(e.spec) as OutsideEffect, base = s.base ?? opts.outside?.base;
      if (!base) throw Error('outside effect without a base URL and no default outside service');
      t.set(`${base} ${s.key}`, { base, key: s.key! });
    }
    return [...t.values()].map(x => ({ ...x, svc: outsideService(x.base, opts.outside?.secret ?? '') }));
  };
  return {
    TELEMETRY: opts.TELEMETRY, OTEL_EXPORT: opts.OTEL_EXPORT,
    store: {
      // (a) The stop is recorded and the id fenced before anything else; repeated stops keep the first time.
      begin: async (idOrRequest, now, until) => {
        let row = resolve(h, idOrRequest);
        // A live turn the package did not start (the WebSocket path, runTurn, plain chat()) and whose tools
        // registered nothing yet: Think's active request id names it. Record it so the stop cancels it.
        if (!row && h.activeTurn?.requestId === idOrRequest) {
          q(h, 'INSERT INTO seams_think_turns(id,kind,request_id,state,created) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING', idOrRequest, 'request', idOrRequest, 'open', now);
          row = turnById(h, idOrRequest);
        }
        const id = row?.id ?? idOrRequest;
        q(h, 'INSERT INTO seams_think_stops(id,started,block_until,already_finished) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING', id, now, row ? null : until, row?.state === 'finished' ? 1 : 0);
        if (!row) q(h, 'UPDATE seams_think_stops SET block_until=? WHERE id=? AND block_until IS NOT NULL', until, id);
        return intentOf(h, q<StopRow>(h, 'SELECT * FROM seams_think_stops WHERE id=?', id)[0]);
      },
      save: async (r: Receipt) => {
        q(h, "INSERT INTO seams_think_receipts(id,body) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body WHERE json_extract(seams_think_receipts.body,'$.verdict')='stopping'", r.runId, JSON.stringify(r));
        q(h, 'UPDATE seams_think_stops SET finished=MAX(finished,?) WHERE id=?', r.verdict === 'stopping' ? 0 : 1, r.runId);
        // A finished stop confirmed the turn closed: its row is no longer open (a submission row is only ever closed here
        // or by turnOpen; a chat row whose in-memory finally was lost to an eviction is closed here too).
        if (r.verdict !== 'stopping') q(h, "UPDATE seams_think_turns SET state='finished' WHERE id=? AND state='open'", r.runId);
      },
    },
    // (b) Think's own cancellation, then live streams and registered schedules; ok only when Think reports the turn closed.
    resources: {
      cancel: async (id) => {
        const row = turnById(h, id), m = mem(h);
        if (row) {
          m.controllers.get(id)?.abort(new StoppedError(id));
          if (row.request_id) { try { h.cancelChat(row.request_id, 'stopped'); } catch {} }
          if (row.kind === 'submission') await h.cancelSubmission(id, 'stopped').catch(() => {});
          for (const r of readersOf(h, id) ?? []) r.cancel('stopped').catch(() => {});
        }
        await cancelSchedules(h, id);
        const deadline = Date.now() + settleMs;
        while (Date.now() < deadline && ((await turnOpen(h, id)) || (readersOf(h, id)?.size ?? 0) > 0 || schedulesLeft(h, id))) {
          await sleep(50);
          await cancelSchedules(h, id);
        }
        return { ok: !(await turnOpen(h, id)) && (readersOf(h, id)?.size ?? 0) === 0 && !schedulesLeft(h, id) };
      },
      inventory: async (id) => ({ alarm_scheduled: schedulesLeft(h, id), sockets: [], rpc_sessions: ((await turnOpen(h, id)) ? 1 : 0) + (readersOf(h, id)?.size ?? 0) }),
    },
    // (c) Every registered Workflow instance; one whose create() is still in flight is waited for, then terminated.
    workflow: {
      status: async (id) => {
        let open = false;
        for (const e of effectsOf(h, id, 'workflow')) { const s = await wfStatus(h, e); if (!terminal(s) && s !== 'none') open = true; }
        return open ? 'running' : 'terminated';
      },
      terminate: async (id) => {
        const deadline = Date.now() + settleMs;
        for (const e of effectsOf(h, id, 'workflow')) {
          let s = await wfStatus(h, e);
          while (s === 'creating' && Date.now() < deadline) { await sleep(50); s = await wfStatus(h, e); }
          if (s === 'creating' || s === 'none' || terminal(s)) continue;
          const spec = JSON.parse(e.spec) as WorkflowEffect, wf = await h.env[spec.binding].get(spec.instanceId);
          try { await wf.terminate(); } catch (err) { if (!terminal((await wf.status()).status)) throw err; }
        }
      },
    },
    // (c) Every registered outside key, plus key = id on the default service: fenced and cancelled in one call each.
    outside: {
      cancel: async (id, signal) => {
        const acks = await Promise.all(targets(id).map(t => t.svc.cancel(t.key, signal)));
        return { ok: acks.every(a => a.ok === true), fenced: acks.every(a => a.fenced === true), running: acks.flatMap(a => a.running ?? []) };
      },
      jobs: async (id, signal) => (await Promise.all(targets(id).map(t => t.svc.jobs(t.key, signal)))).flat(),
    },
    recovery: {
      schedule: async () => {
        if (typeof h[cb] !== 'function') return; // no retry method: a "stopping" receipt is only retried by calling stopThink again
        if (!h.getSchedules().some(s => s.callback === cb)) await h.schedule(2, cb);
      },
    },
    // (d) What completed and cannot be undone: outside jobs done during the stop, Workflows that completed, schedules that ran.
    effects: async (id, since) => {
      const done: CompletedEffect[] = [];
      const seen = new Set<string>();
      for (const t of targets(id)) for (const j of await t.svc.jobs(t.key, AbortSignal.timeout(1000)))
        if (j.state === 'done' && (j.ended_at ?? 0) >= since && !seen.has(j.job_id)) { seen.add(j.job_id); done.push({ id: j.job_id, description: 'Outside job completed during stop' }); }
      for (const e of effectsOf(h, id, 'workflow')) if ((await wfStatus(h, e)) === 'complete') done.push({ id: `workflow:${(JSON.parse(e.spec) as WorkflowEffect).instanceId}`, description: 'Workflow completed; not undone' });
      const live = new Set(h.getSchedules().map(s => s.id));
      for (const e of effectsOf(h, id, 'schedule')) if (e.ref && e.state === 'started' && !live.has(e.ref)) done.push({ id: `schedule:${e.ref}`, description: 'Schedule ran before it could be cancelled' });
      return { completed_during_stop: done, revert_options: [] };
    },
  };
}
function intentOf(h: Host, s: StopRow): Intent {
  const blocked = s.block_until !== null && !turnById(h, s.id);
  return { runId: s.id, outsideKey: s.id, started: s.started, alreadyFinished: !!s.already_finished, ...(blocked ? { block: { blocked_until: s.block_until! } } : {}) };
}
async function clearRetry(h: Host, cb: string) {
  if (q(h, 'SELECT 1 FROM seams_think_stops WHERE finished=0 LIMIT 1').length) return;
  for (const s of h.getSchedules()) if (s.callback === cb) await h.cancelSchedule(s.id).catch(() => false);
}

/**
 * Stop a Think turn by request id, submission id or chatTurn id, and everything its tools registered.
 * (a) records the stop and fences the id, (b) Think's chat() signal / cancelChat / cancelSubmission,
 * (c) reconciles registered effects through @seams/stop, (d) returns the standard receipt.
 * Unknown ids are blocked for 24 hours and answer no_run_yet. Idempotent; call again to retry.
 */
export async function stopThink(agent: object, id: string, opts: StopThinkOptions = {}): Promise<Receipt> {
  const h = agent as Host;
  const receipt = await stop(stopEnv(h, opts), id, { signal: opts.signal, timeoutMs: opts.timeoutMs });
  if (receipt.verdict !== 'stopping') await clearRetry(h, opts.retryCallback ?? 'seamsRetryStops');
  return receipt;
}

/** Re-run reconciliation for every unfinished stop (the retry method withSeams() schedules). */
export async function retryStops(agent: object, opts: StopThinkOptions = {}): Promise<number> {
  const h = agent as Host, env = stopEnv(h, opts), cb = opts.retryCallback ?? 'seamsRetryStops';
  for (const s of q<StopRow>(h, 'SELECT * FROM seams_think_stops WHERE finished=0')) {
    q(h, 'UPDATE seams_think_stops SET attempts=attempts+1 WHERE id=?', s.id);
    try { await reconcile(env, intentOf(h, s), { timeoutMs: opts.timeoutMs }); } catch {}
  }
  const left = q<StopRow>(h, 'SELECT * FROM seams_think_stops WHERE finished=0');
  if (left.length && typeof h[cb] === 'function') await h.schedule(Math.min(60, 2 ** Math.min(6, Math.max(...left.map(s => s.attempts)))), cb);
  else await clearRetry(h, cb);
  return left.length;
}

/** The last saved receipt for an id, or null. */
export function readReceipt(agent: object, idOrRequest: string): Receipt | null {
  const h = agent as Host, id = resolve(h, idOrRequest)?.id ?? idOrRequest;
  const row = q<{ body: string }>(h, 'SELECT body FROM seams_think_receipts WHERE id=?', id)[0];
  return row ? JSON.parse(row.body) : null;
}

/**
 * Worker side: call the agent's seamsStop over RPC, retrying when the call itself fails (eviction, reset).
 * Pass a function that returns a fresh stub: a stub whose object was reset stays broken. The stop is idempotent.
 */
export async function requestStop(stub: StopStub | (() => StopStub | Promise<StopStub>), id: string, { attempts = 3, delayMs = 100 } = {}): Promise<Receipt> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try { const target = typeof stub === 'function' ? await stub() : stub; return await target.seamsStop(id); } catch (e) { last = e; await sleep(delayMs * (i + 1)); }
  }
  return { runId: id, verdict: 'stopping', state: 'stopping', completed_during_stop: [], revert_options: [], unresolved: ['agent'],
    components: { agent: { ok: false, error: String(last).slice(0, 200) } }, recorded_at: new Date().toISOString() };
}

export interface StopStub { seamsStop(id: string): Promise<Receipt> }

// ---------------------------------------------------------------- one-line wiring
export interface SeamsAgent {
  seamsStop(id: string): Promise<Receipt>;
  seamsReceipt(id: string): Receipt | null;
  seamsRetryStops(): Promise<void>;
  seamsChat(id: string, message: unknown, callback: object, options?: { signal?: AbortSignal; [k: string]: unknown }): Promise<void>;
  seamsSubmit(id: string, messages: unknown[], options?: Record<string, unknown>): Promise<{ submissionId: string; accepted: boolean; status: string }>;
}
/**
 * Wrap your Think subclass: beforeTurn refuses stopped turns, onChatRecovery does not continue them,
 * getModel is fenced, and seamsStop/seamsReceipt/seamsChat/seamsSubmit/seamsRetryStops are added.
 *   export const MyAgent = withSeams(class extends Think<Env> { ... }, env => ({ outside: { base: env.JOB_SERVER } }));
 */
export function withSeams<B extends new (...args: any[]) => object>(Base: B, config: (env: any) => StopThinkOptions = () => ({})) {
  const Parent = Base as unknown as new (...args: any[]) => any;
  class Seams extends Parent {
    seamsStop(id: string) { return stopThink(this, id, config(this.env)); }
    seamsReceipt(id: string) { return readReceipt(this, id); }
    async seamsRetryStops() { await retryStops(this, config(this.env)); }
    seamsChat(id: string, message: unknown, callback: object, options?: { signal?: AbortSignal }) { return chatTurn(this, id, message, callback, options); }
    seamsSubmit(id: string, messages: unknown[], options?: Record<string, unknown>) { return submitTurn(this, id, messages, options); }
    async beforeTurn(ctx: any) { await guardTurn(this, ctx); return super.beforeTurn(ctx); }
    async onChatRecovery(ctx: any) {
      if (recoveryStopped(this, ctx)) { void retryStops(this, config(this.env)).catch(() => {}); return { continue: false, persist: false }; }
      return super.onChatRecovery(ctx);
    }
    getModel() {
      const m = super.getModel();
      return m && typeof m.then === 'function' ? m.then((x: unknown) => fenceModel(this, x)) : fenceModel(this, m);
    }
  }
  return Seams as unknown as new (...args: ConstructorParameters<B>) => InstanceType<B> & SeamsAgent;
}
