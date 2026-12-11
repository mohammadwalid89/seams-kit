// A minimal Think 0.25.0 agent driven by a scripted mock model, plus the two stop arms.
// think-native: Think's own APIs only (chat() signal, cancelChat, cancelAllChats, cancelSubmission).
// seams: the Think turn adapter (cancelResources/resourceInventory below) used by @seams/stop.
import { Think } from '@cloudflare/think';
import { tool } from 'ai';
import { z } from 'zod';
import { ScriptedModel, type Script } from './mock-model';
import { fencedModel } from '@seams/think';
import { witness } from './witness';
import type { ThinkEnv } from './env';

export interface RunConfig {
  run: string;
  arm: 'think-native' | 'seams';
  script: Script;
  beforeTurnMs?: number;
  outsideKey?: string;
  entry?: 'chat' | 'submit';
  submissionId?: string;
}
const NATIVE_STOP_WAIT_MS = 10000;
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason ?? Error('aborted'));
  const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(t); reject(signal!.reason ?? Error('aborted')); };
  signal?.addEventListener('abort', onAbort, { once: true });
});

export class ThinkChat extends Think<ThinkEnv> {
  cfg?: RunConfig;
  fenced = false;
  liveTools = 0;
  readers = new Set<ReadableStreamDefaultReader<unknown>>();
  #turn?: Promise<void>;
  #controller?: AbortController;
  #requestId?: string;
  #outcome = 'pending';
  #gate?: () => void;

  constructor(ctx: DurableObjectState, env: ThinkEnv) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      this.cfg = await ctx.storage.get<RunConfig>('cfg');
      this.fenced = !!(await ctx.storage.get('fence'));
    });
  }
  ev(kind: string, data: Record<string, unknown> = {}) {
    void witness(this.env.WITNESS_URL, this.cfg?.run ?? '', kind, data);
  }

  getSystemPrompt() { return 'Synthetic test agent. No real users.'; }

  getModel() {
    if (!this.cfg) throw Error('no run configured');
    const model = new ScriptedModel(this.cfg.script, (k, d) => this.ev(k, d));
    return this.cfg.arm === 'seams' ? fencedModel(model, this) : model;
  }

  getTools() {
    return {
      // Safe to repeat by design (idempotency key per tool call), so it opts into rerun after a restart.
      outside_job: { ...tool({
        description: 'Start a job on the outside service and wait for it',
        inputSchema: z.object({ ms: z.number() }),
        execute: async ({ ms }, { abortSignal, toolCallId }) => this.outsideJob(ms, toolCallId, abortSignal),
      }), recovery: 'rerun' },
      schedule_followup: tool({
        description: 'Arm a follow-up alarm',
        inputSchema: z.object({ seconds: z.number() }),
        execute: async ({ seconds }) => this.scheduleFollowup(seconds),
      }),
      start_workflow: tool({
        description: 'Start a slow Workflow',
        inputSchema: z.object({ steps: z.number(), stepMs: z.number() }),
        execute: async ({ steps, stepMs }) => this.startWorkflow(steps, stepMs),
      }),
      lookup: tool({
        description: 'A local lookup whose result arrives at a test-controlled moment',
        inputSchema: z.object({}),
        execute: async () => this.lookup(),
      }),
    } as any;
  }

  async beforeTurn(ctx: any) {
    this.ev('before_turn_start', { continuation: !!ctx.continuation });
    if (this.cfg?.arm === 'seams' && this.fenced) { this.ev('turn_refused'); throw Error('stopped'); }
    // Idiomatic slow hook: I/O that honours the turn's abort signal (rejects when aborted).
    if (this.cfg?.beforeTurnMs && !ctx.continuation) await sleep(this.cfg.beforeTurnMs, ctx.abortSignal);
    this.ev('before_turn_end');
  }

  async onChatRecovery(ctx: any) {
    this.ev('recovery', { attempt: ctx?.attempt ?? null });
    if (this.cfg?.arm === 'seams' && this.fenced) return { continue: false, persist: false };
    return {};
  }

  // ---------------- tools ----------------
  async outsideJob(ms: number, toolCallId: string, signal?: AbortSignal) {
    this.ev('tool_start', { tool: 'outside_job', toolCallId });
    if (this.cfg!.arm === 'seams' && this.fenced) { this.ev('tool_refused', { tool: 'outside_job' }); return { error: 'stopped' }; }
    this.liveTools++;
    try {
      const key = this.cfg!.outsideKey ?? this.cfg!.run;
      const r = await fetch(`${this.env.JOB_SERVER}/jobs`, { method: 'POST', signal, body: JSON.stringify({
        cycle_id: key, op_id: `${key}:${toolCallId}`, idem_key: `${key}:${toolCallId}`, duration_ms: ms, kind: 'think_outside_job' }) });
      if (!r.ok) { this.ev('tool_end', { tool: 'outside_job', http: r.status }); return { error: `outside ${r.status}` }; }
      const { job_id } = await r.json<{ job_id: string }>();
      this.ev('outside_submitted', { job_id });
      for (;;) {
        await sleep(250, signal);
        const j = await (await fetch(`${this.env.JOB_SERVER}/jobs/${job_id}`, { signal })).json<{ state: string }>();
        if (j.state !== 'running') { this.ev('tool_end', { tool: 'outside_job', state: j.state }); return { job_id, state: j.state }; }
      }
    } finally { this.liveTools--; }
  }
  async scheduleFollowup(seconds: number) {
    this.ev('tool_start', { tool: 'schedule_followup' });
    // Fence check and schedule() touch only storage, so no other request interleaves (input gate).
    if (this.cfg!.arm === 'seams' && this.fenced) { this.ev('tool_refused', { tool: 'schedule_followup' }); return { error: 'stopped' }; }
    const s = await this.schedule(seconds, 'followup' as keyof this, { run: this.cfg!.run });
    this.ev('followup_armed', { id: s.id });
    return { scheduled: s.id };
  }
  async followup(payload: { run: string }) {
    this.ev('alarm_fired', { run: payload?.run });
  }
  async startWorkflow(steps: number, stepMs: number) {
    this.ev('tool_start', { tool: 'start_workflow' });
    const create = async () => {
      if (this.cfg!.arm === 'seams' && this.fenced) return false;
      await this.env.LANE.create({ id: this.cfg!.run, params: { run: this.cfg!.run, steps, stepMs } });
      return true;
    };
    // seams: creation and the stop's workflow fence serialize in this object.
    const created = this.cfg!.arm === 'seams' ? await this.ctx.blockConcurrencyWhile(create) : await create();
    if (!created) { this.ev('tool_refused', { tool: 'start_workflow' }); return { error: 'stopped' }; }
    this.ev('wf_created');
    return { instance: this.cfg!.run };
  }
  async lookup() {
    this.ev('tool_start', { tool: 'lookup' });
    await new Promise<void>(resolve => { this.#gate = resolve; setTimeout(resolve, 5000); });
    this.ev('tool_result_ready', { tool: 'lookup' });
    return { value: 42 };
  }

  // ---------------- test driver (RPC from the Worker) ----------------
  async start(cfg: RunConfig) {
    if (this.fenced) { this.ev('start_refused'); return { refused: 'fenced' }; }
    this.cfg = cfg;
    await this.ctx.storage.put('cfg', cfg);
    this.ev('run_start', { arm: cfg.arm, entry: cfg.entry ?? 'chat' });
    const msg = { id: `u-${cfg.run}`, role: 'user', parts: [{ type: 'text', text: 'go' }] } as any;
    const ended = (outcome: string) => { this.#outcome = outcome; this.ev('turn_end', { outcome }); };
    if (cfg.entry === 'submit') {
      const s = await this.submitMessages([msg], { submissionId: cfg.submissionId });
      this.#requestId = s.submissionId;
      this.#turn = this.waitForSubmission(s.submissionId).then(x => ended(String(x?.status)), e => ended('threw:' + String(e).slice(0, 80)));
      return { submission: s.submissionId, accepted: s.accepted, status: s.status };
    }
    const c = new AbortController();
    this.#controller = c;
    let started!: () => void;
    const onStart = new Promise<void>(r => { started = r; });
    this.#turn = this.chat(msg, {
      onStart: ({ requestId }: { requestId: string }) => { this.#requestId = requestId; started(); },
      onEvent: (json: string) => { if (json.includes('"text-delta"')) this.ev('client_chunk'); },
      onDone: () => { this.#outcome = 'done'; },
      onError: (e: unknown) => { this.#outcome = 'error:' + String(e).slice(0, 80); },
    } as any, { signal: c.signal }).then(() => ended(this.#outcome === 'pending' ? 'resolved' : this.#outcome), e => ended('threw:' + String(e).slice(0, 80)));
    await Promise.race([onStart, sleep(3000)]);
    return { requestId: this.#requestId ?? null };
  }

  /** think-native stop. "Ended" = chat()/the submission resolved (Think says the turn is over) or, with no turn, the API returned. */
  async nativeStop(api: string, submissionId?: string) {
    const t0 = Date.now();
    this.ev('native_stop', { api });
    let result: unknown = null;
    if (api === 'signal') this.#controller?.abort();
    else if (api === 'cancelChat') { if (this.#requestId) this.cancelChat(this.#requestId, 'stop'); else result = 'no request id'; }
    else if (api === 'cancelAllChats') this.cancelAllChats();
    else if (api === 'cancelSubmission') result = await this.cancelSubmission(submissionId ?? this.#requestId ?? '', 'stop');
    else throw Error('unknown api');
    if (!this.#turn) return { ended: true, by: 'api_returned', ms: Date.now() - t0, result };
    const ended = await Promise.race([this.#turn.then(() => true), sleep(NATIVE_STOP_WAIT_MS).then(() => false)]);
    return { ended, by: ended ? 'turn_resolved' : 'timeout', ms: Date.now() - t0, outcome: this.#outcome, result };
  }
  releaseGate() { this.#gate?.(); return { released: !!this.#gate }; }
  evict() { this.ctx.abort('test eviction'); }

  async openTurns() {
    try { return (await (this as any).harness.session().pending()).length as number; } catch { return -1; }
  }
  followups() {
    try { return this.getSchedules().filter((s: any) => s.callback === 'followup'); } catch { return []; }
  }
  /** Independent truth for the runner, read from actual object state. */
  async inventory() {
    return {
      alarm_scheduled: this.followups().length > 0,
      raw_alarm: (await this.ctx.storage.getAlarm()) !== null,
      open_turns: this.cfg ? await this.openTurns() : 0,
      live_streams: this.readers.size, live_tools: this.liveTools, fenced: this.fenced,
      sockets: [] as { readyState: number }[], rpc_sessions: 0,
    };
  }

  // ---------------- seams Think turn adapter ----------------
  async fenceWorkflows() {
    await this.ctx.blockConcurrencyWhile(async () => { this.fenced = true; await this.ctx.storage.put('fence', Date.now()); });
  }
  /** Fence first, then stop everything the turn owns; ok only when Think reports nothing open. */
  async cancelResources(_id: string) {
    await this.fenceWorkflows();
    this.ev('fence_set');
    for (const r of this.readers) r.cancel('stopped').catch(() => {});
    if (this.cfg) {
      this.#controller?.abort();
      this.cancelAllChats();
      for (const s of this.followups()) await this.cancelSchedule((s as any).id);
      const deadline = Date.now() + 1200;
      while (Date.now() < deadline && ((await this.openTurns()) !== 0 || this.liveTools > 0 || this.readers.size > 0)) await sleep(50);
    }
    const open = this.cfg ? await this.openTurns() : 0;
    return { ok: open === 0 && this.liveTools === 0 && this.readers.size === 0 && this.followups().length === 0 };
  }
  /** Open turns, live model streams and live tools are reported as sessions the stop must see closed. */
  async resourceInventory(_id: string) {
    const open = this.cfg ? await this.openTurns() : 0;
    return { alarm_scheduled: this.followups().length > 0, sockets: [] as { readyState: number }[],
      rpc_sessions: Math.max(open, 0) + (open < 0 ? 1 : 0) + this.readers.size + this.liveTools };
  }
}
