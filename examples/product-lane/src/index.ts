// Test-only Worker for the product-lane stop cases: per run, a Queue consumer, an R2 multipart
// upload and a streamed model call. Every /lane route needs TEST_HOOKS=1.
import { stop, guardedEffect } from '@seams/stop';
import { laneAdapters, admit, lane, queuePort, effectCycle } from './seams';
import { schema } from '../../_shared/d1-store';
import type { Env } from '../../_shared/types';
import { witness } from './witness';
import type { LaneEnv, LaneMessage, RunConfig } from './env';
export { Lane } from './lane';
export { Finisher } from './finisher';

const json = (v: unknown, status = 200) => Response.json(v, { status });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export default {
  async fetch(req: Request, env: LaneEnv, ctx: ExecutionContext): Promise<Response> {
    const p = new URL(req.url).pathname;
    if (p === '/llms.txt') return new Response('Seams product-lane stop test target (local: Queues, R2 multipart, mock model)');
    if (env.TEST_HOOKS !== '1') return new Response('Not found', { status: 404 });
    if (env.ADMIN_TOKEN && req.headers.get('x-admin-token') !== env.ADMIN_TOKEN) return new Response('Unauthorized', { status: 401 });
    const m = p.match(/^\/lane\/([A-Za-z0-9_.-]+)\/(start|stop|receipt|inventory|cleanup|restart)$/);
    if (!m) return new Response('Not found', { status: 404 });
    const run = m[1], action = m[2];
    try {
      if (action === 'start') {
        const b = await req.json<Omit<RunConfig, 'run'>>();
        if (b.arm === 'seams') { const a = await admit(env, run); if (!('ok' in a)) return json(a, 409); }
        const r = await lane(env, run).start({ ...b, run });
        return json(r, 'ok' in r ? 200 : 409);
      }
      if (action === 'stop') {
        const b = await req.json<{ arm: string }>();
        if (b.arm === 'flag-only') { const r = await lane(env, run).flagStop(); return json(r, r.stopped ? 200 : 404); }
        if (env.STOP_TOKEN && req.headers.get('authorization') !== `Bearer ${env.STOP_TOKEN}`) return new Response('Unauthorized', { status: 401 });
        if (b.arm === 'hand-written') return json(await lane(env, run).handStop());
        await schema(env as unknown as Env); // a stop can be the first request on a fresh database (stop before start)
        const stopping = stop(laneAdapters(env), run);
        ctx.waitUntil(stopping.then(() => {}, () => {}));
        const r = await stopping;
        return json(r, r.verdict === 'stopping' ? 202 : 200);
      }
      if (action === 'receipt') {
        const row = await env.DB.prepare('SELECT body FROM seams_receipts WHERE id=?').bind(run).first<{ body: string }>().catch(() => null);
        return json(JSON.parse(row?.body ?? '{"state":"none"}'));
      }
      if (action === 'inventory') return json(await lane(env, run).inventory());
      if (action === 'cleanup') return json(await lane(env, run).cleanup());
      if (action === 'restart') { const r = await lane(env, run).restart().then(() => 'returned', (e: unknown) => String(e).slice(0, 160)); return json({ restarted: true, rpc: r }); }
    } catch (e) { return json({ error: String(e).slice(0, 300) }, 500); }
    return new Response('Not found', { status: 404 });
  },

  // Consumer for pl-main and its dead-letter queue pl-dlq.
  //   seams:        drop at delivery when fenced; the effect runs only under a lease (guardedEffect).
  //   hand-written: read the run's stop flag at delivery and again immediately before the effect.
  //   flag-only:    no check.
  // `unfenced` (control-unfenced-consumer) makes a seams or hand-written effect consumer skip its check.
  async queue(batch: MessageBatch<LaneMessage>, env: LaneEnv): Promise<void> {
    const dlq = batch.queue.endsWith('-dlq');
    await Promise.all(batch.messages.map(async (msg) => {
      const b = msg.body, ev = (kind: string, d: Record<string, unknown> = {}) => witness(env.WITNESS_URL, b.run, kind, d);
      const checked = !(b.kind === 'effect' && b.unfenced);
      const fenced = b.arm === 'seams' && checked;
      const flagged = b.arm === 'hand-written' && checked;
      const op = b.kind === 'effect' ? (dlq ? `dlq:${b.op}` : `${b.op}#${msg.attempts}`) : `finalize#${msg.attempts}`;
      await ev('q_delivered', { op, attempt: msg.attempts, dlq });
      try {
        // seams: drop before anything else when the run is fenced (ack: the message is done).
        if (fenced && (await lane(env, b.run).isFenced())) { await ev('q_dropped', { op, where: 'delivery' }); msg.ack(); return; }
        // hand-written: the same check against the plain stop flag.
        if (flagged && (await lane(env, b.run).isHandStopped())) { await ev('q_dropped', { op, where: 'delivery' }); msg.ack(); return; }
        if (b.kind === 'finalize') {
          const r = await lane(env, b.run).finalize(b.uploadId);
          // With the v4 completeHoldMs knob the object already witnessed r2_complete when complete() returned.
          await ev(r.ok ? ('witnessed' in r && r.witnessed ? 'r2_finalize_returned' : 'r2_complete') : 'r2_complete_refused', { op, why: r.ok ? undefined : r.why });
          msg.ack(); return;
        }
        if (!dlq && msg.attempts <= b.fail) { await ev('q_retry_scheduled', { op }); msg.retry({ delaySeconds: b.retryDelayS }); return; }
        await ev('q_work_start', { op });
        await sleep(b.workMs);
        const effect = async () => {
          // q_effect_begin: the effect request is about to leave the Worker (check or lease passed).
          await ev('q_effect_begin', { op });
          // slowEffect: the request goes through the frozen fault proxy with a `slow_effect` match, so
          // the case can give the outside call a latency (the request has left; it cannot be recalled).
          const r = await fetch(`${env.JOB_SERVER}/jobs${b.slowEffect ? '?via=slow_effect' : ''}`, { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ cycle_id: effectCycle(b.run), op_id: op, idem_key: `${b.run}:${op}`, duration_ms: 1 }) });
          if (!r.ok) throw Error(`ledger ${r.status}`);
          await ev('q_effect', { op });
        };
        if (fenced) {
          const r = await guardedEffect(queuePort(env), b.run, op, effect);
          if (r.dropped) await ev('q_dropped', { op, where: 'effect' });
        } else if (flagged && (await lane(env, b.run).isHandStopped())) {
          await ev('q_dropped', { op, where: 'effect' });
        } else await effect();
        msg.ack();
      } catch (e) { await ev('q_error', { op, e: String(e).slice(0, 160) }); msg.retry({ delaySeconds: 1 }); }
    }));
  },
};
