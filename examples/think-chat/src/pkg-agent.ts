// seams-pkg arm: the same Think 0.25.0 agent, mock model and tools as agent.ts, stopped only through
// @seams/think's public API (withSeams, registerEffect, StoppedError). No stop logic lives here:
// the tools record each effect before starting it, and withSeams adds beforeTurn/onChatRecovery/getModel
// fencing plus seamsStop/seamsReceipt/seamsChat. Test-driver methods (start, inventory, gate, evict) are
// harness code, shared in shape with agent.ts.
import { Think } from '@cloudflare/think';
import { tool } from 'ai';
import { z } from 'zod';
import { withSeams, registerEffect, StoppedError } from '@seams/think';
import { ScriptedModel } from './mock-model';
import { witness } from './witness';
import type { ThinkEnv } from './env';
import type { RunConfig } from './agent';

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason ?? Error('aborted'));
  const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(t); reject(signal!.reason ?? Error('aborted')); };
  signal?.addEventListener('abort', onAbort, { once: true });
});

class PkgChatBase extends Think<ThinkEnv> {
  cfg?: Omit<RunConfig, 'arm'> & { arm: string };
  #turn?: Promise<void>;
  #gate?: () => void;

  constructor(ctx: DurableObjectState, env: ThinkEnv) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => { this.cfg = await ctx.storage.get('cfg'); });
  }
  ev(kind: string, data: Record<string, unknown> = {}) { void witness(this.env.WITNESS_URL, this.cfg?.run ?? '', kind, data); }

  getSystemPrompt() { return 'Synthetic test agent. No real users.'; }
  getModel() {
    if (!this.cfg) throw Error('no run configured');
    return new ScriptedModel(this.cfg.script, (k, d) => this.ev(k, d)) as any;
  }
  getTools() {
    return {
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
    if (this.cfg?.beforeTurnMs && !ctx.continuation) await sleep(this.cfg.beforeTurnMs, ctx.abortSignal);
    this.ev('before_turn_end');
  }
  async onChatRecovery(ctx: any) { this.ev('recovery', { attempt: ctx?.attempt ?? null }); return {}; }

  // ---------------- tools: each effect is registered before it starts ----------------
  refused(tool: string, e: unknown) {
    if (e instanceof StoppedError) { this.ev('tool_refused', { tool }); return { error: 'stopped' }; }
    throw e;
  }
  async outsideJob(ms: number, toolCallId: string, signal?: AbortSignal) {
    this.ev('tool_start', { tool: 'outside_job', toolCallId });
    let effect;
    try { effect = registerEffect(this, { kind: 'outside' }); } catch (e) { return this.refused('outside_job', e); }
    const key = effect.key;
    const r = await fetch(`${this.env.JOB_SERVER}/jobs`, { method: 'POST', signal, body: JSON.stringify({
      cycle_id: key, op_id: `${key}:${toolCallId}`, idem_key: `${key}:${toolCallId}`, duration_ms: ms, kind: 'think_outside_job' }) });
    if (!r.ok) { effect.ended(); this.ev('tool_end', { tool: 'outside_job', http: r.status }); return { error: `outside ${r.status}` }; }
    const { job_id } = await r.json<{ job_id: string }>();
    effect.started(job_id);
    this.ev('outside_submitted', { job_id });
    for (;;) {
      await sleep(250, signal);
      const j = await (await fetch(`${this.env.JOB_SERVER}/jobs/${job_id}`, { signal })).json<{ state: string }>();
      if (j.state !== 'running') { this.ev('tool_end', { tool: 'outside_job', state: j.state }); return { job_id, state: j.state }; }
    }
  }
  async scheduleFollowup(seconds: number) {
    this.ev('tool_start', { tool: 'schedule_followup' });
    let effect;
    try { effect = registerEffect(this, { kind: 'schedule' }); } catch (e) { return this.refused('schedule_followup', e); }
    const s = await this.schedule(seconds, 'followup' as keyof this, { run: this.cfg!.run });
    effect.started(s.id);
    this.ev('followup_armed', { id: s.id });
    return { scheduled: s.id };
  }
  async followup(payload: { run: string }) { this.ev('alarm_fired', { run: payload?.run }); }
  async startWorkflow(steps: number, stepMs: number) {
    this.ev('tool_start', { tool: 'start_workflow' });
    const run = this.cfg!.run;
    let effect;
    try { effect = registerEffect(this, { kind: 'workflow', binding: 'LANE', instanceId: run }); } catch (e) { return this.refused('start_workflow', e); }
    try { await this.env.LANE.create({ id: run, params: { run, steps, stepMs } }); effect.started(); }
    catch (e) { effect.ended(); throw e; }
    this.ev('wf_created');
    return { instance: run };
  }
  async lookup() {
    this.ev('tool_start', { tool: 'lookup' });
    await new Promise<void>(resolve => { this.#gate = resolve; setTimeout(resolve, 5000); });
    this.ev('tool_result_ready', { tool: 'lookup' });
    return { value: 42 };
  }

  // ---------------- test driver (RPC from the Worker) ----------------
  async start(cfg: RunConfig | (Omit<RunConfig, 'arm'> & { arm: string })) {
    const msg = { id: `u-${cfg.run}`, role: 'user', parts: [{ type: 'text', text: 'go' }] } as any;
    const self = this as unknown as Pkg;
    let outcome = 'pending';
    const ended = (o: string) => { outcome = o; this.ev('turn_end', { outcome: o }); };
    // The turn id is the run id; a stop for it that came first refuses the turn here.
    try {
      if (cfg.entry === 'submit') {
        const s = await self.seamsSubmit(cfg.submissionId ?? cfg.run, [msg]);
        this.cfg = cfg; await this.ctx.storage.put('cfg', cfg);
        this.#turn = this.waitForSubmission(s.submissionId).then(x => ended(String(x?.status)), e => ended('threw:' + String(e).slice(0, 80)));
        return { submission: s.submissionId, accepted: s.accepted, status: s.status };
      }
      this.cfg = cfg;
      await this.ctx.storage.put('cfg', cfg);
      let started!: () => void, requestId: string | null = null;
      const onStart = new Promise<void>(r => { started = r; });
      this.#turn = self.seamsChat(cfg.run, msg, {
        onStart: ({ requestId: id }: { requestId: string }) => { requestId = id; started(); },
        onEvent: (json: string) => { if (json.includes('"text-delta"')) this.ev('client_chunk'); },
        onDone: () => { outcome = 'done'; },
        onError: (e: unknown) => { outcome = 'error:' + String(e).slice(0, 80); },
      }).then(() => ended(outcome === 'pending' ? 'resolved' : outcome), e => ended('threw:' + String(e).slice(0, 80)));
      this.ev('run_start', { arm: cfg.arm, entry: 'chat' });
      await Promise.race([onStart, sleep(3000)]);
      return { requestId };
    } catch (e) {
      if (e instanceof StoppedError) { this.ev('start_refused'); return { refused: 'stopped' }; }
      throw e;
    }
  }
  releaseGate() { this.#gate?.(); return { released: !!this.#gate }; }
  evict() { this.ctx.abort('test eviction'); }
  async openTurns() {
    try { return (await (this as any).harness.session().pending()).length as number; } catch { return -1; }
  }
  followups() {
    try { return this.getSchedules().filter((s: any) => s.callback === 'followup'); } catch { return []; }
  }
  /** Independent truth for the runner, read from actual object state (not from the package). */
  async inventory() {
    return {
      alarm_scheduled: this.followups().length > 0,
      raw_alarm: (await this.ctx.storage.getAlarm()) !== null,
      open_turns: this.cfg ? await this.openTurns() : 0,
      sockets: [] as { readyState: number }[], rpc_sessions: 0,
    };
  }
}

export const ThinkChatPkg = withSeams(PkgChatBase, (env: ThinkEnv) => ({ outside: { base: env.JOB_SERVER, secret: env.JOB_SECRET } }));
export type Pkg = InstanceType<typeof ThinkChatPkg>;
