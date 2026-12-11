// seams arm: @seams/stop with the existing D1 store (examples/_shared/d1-store.ts) for intent,
// 24 h blocks, receipts and outside fencing, plus the three product adapters from @seams/stop,
// wired to the run's Durable Object (src/lane.ts), the R2 binding and the outside ledger.
// This lane has no Workflow: "no instance" is nothing to stop.
import { outsideKey, outsideService, queueAdapter, r2MultipartAdapter, aiCallAdapter, type StopEnvironment, type QueueFencePort, type R2RunPort, type R2BucketLike } from '@seams/stop';
import { adapters, schema } from '../../_shared/d1-store';
import { createStatements } from '../../_shared/generations';
import type { Env } from '../../_shared/types';
import type { LaneEnv } from './env';

export const lane = (env: LaneEnv, run: string) => env.LANE_DO.get(env.LANE_DO.idFromName(run));
/** Queue effects are recorded on the outside ledger under this cycle (see README: why not the run key). */
export const effectCycle = (run: string) => `${run}:q`;

export function queuePort(env: LaneEnv): QueueFencePort {
  return {
    fence: async (run) => lane(env, run).fence(),
    leases: async (run) => lane(env, run).qLeases(),
    acquire: async (run, op) => lane(env, run).qAcquire(op),
    release: async (run, op) => { await lane(env, run).qRelease(op); },
  };
}
export function r2Port(env: LaneEnv): R2RunPort {
  return {
    fence: async (run) => lane(env, run).r2Fence(),
    uploads: async (run) => lane(env, run).r2Uploads(),
    acquire: async (run, id) => lane(env, run).r2Acquire(id),
    release: async (run, id, done, at) => { await lane(env, run).r2Release(id, done, at); },
  };
}

export function laneAdapters(env: LaneEnv): StopEnvironment {
  const base = adapters(env as unknown as Env);
  return {
    ...base,
    workflow: { status: async () => 'terminated', terminate: async () => {} },
    resources: { cancel: async (id) => lane(env, id).cancelResources(), inventory: async (id) => lane(env, id).resourceInventory() },
    outside: outsideService(env.JOB_SERVER, env.JOB_SECRET ?? ''),
    products: [
      queueAdapter(queuePort(env), {
        effects: async (run, signal) => {
          const r = await fetch(`${env.JOB_SERVER}/jobs-all?cycle=${encodeURIComponent(effectCycle(run))}`, { signal });
          if (!r.ok) throw Error(`ledger ${r.status}`);
          return ((await r.json()) as { op_id: string; started_at: number }[]).map(j => ({ op_id: j.op_id, at: j.started_at }));
        },
      }),
      r2MultipartAdapter(r2Port(env), env.BUCKET as unknown as R2BucketLike),
      aiCallAdapter({ cancel: async (run) => lane(env, run).aiCancel(), inventory: async (run) => lane(env, run).aiInventory() }),
    ],
  };
}

/** Admission: a run is registered in D1 before any work; an earlier stop (intent or 24 h block) refuses it. */
export async function admit(env: LaneEnv, id: string) {
  await schema(env as unknown as Env);
  const now = Date.now();
  const results = await env.DB.batch(createStatements(env.DB, id, now));
  const block = await env.DB.prepare('SELECT until AS blocked_until FROM seams_blocks WHERE id=? AND until>?').bind(id, now).first<{ blocked_until: number }>();
  if (block) return { refused: 'blocked', blocked_until: block.blocked_until };
  if (!results[3].meta.changes) return { refused: 'stopped_or_duplicate' };
  return { ok: true, outsideKey: outsideKey(id, (results[5].results[0] as { gen: number }).gen) };
}
