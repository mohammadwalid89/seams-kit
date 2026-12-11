// seams arm: @seams/stop with the existing D1 store, outside-job and Workflow adapters
// (examples/_shared/d1-store.ts). Only two things are Think-specific: RESOURCE is the
// Think agent (its cancelResources/resourceInventory are the turn adapter), and a run
// that never started its Workflow has none, so the Workflow lookup first fences
// creation in the agent and then treats "no instance" as nothing to stop.
import { outsideKey, type StopEnvironment } from '@seams/stop';
import { workflowAdapter } from '@seams/think';
import { adapters, schema } from '../../_shared/d1-store';
import { createStatements } from '../../_shared/generations';
import type { Env } from '../../_shared/types';
import type { ThinkEnv } from './env';

const agent = (env: ThinkEnv, id: string) => (env.RESOURCE as DurableObjectNamespace).get(env.RESOURCE.idFromName(id)) as unknown as { fenceWorkflows(): Promise<void> };
export function thinkAdapters(env: ThinkEnv): StopEnvironment {
  // The generic part (no instance = nothing to stop; a failed terminate of a finished instance is fine) is @seams/think's.
  return { ...adapters(env as unknown as Env), workflow: workflowAdapter((id) => env.LANE.get(id), (id) => agent(env, id).fenceWorkflows()) };
}

/** Admission: a run is registered in D1 before any work; an earlier stop (intent or 24 h block) refuses it. */
export async function admit(env: ThinkEnv, id: string) {
  await schema(env as unknown as Env);
  const now = Date.now();
  const results = await env.DB.batch(createStatements(env.DB, id, now));
  const block = await env.DB.prepare('SELECT until AS blocked_until FROM seams_blocks WHERE id=? AND until>?').bind(id, now).first<{ blocked_until: number }>();
  if (block) return { refused: 'blocked', blocked_until: block.blocked_until };
  if (!results[3].meta.changes) return { refused: 'stopped_or_duplicate' };
  return { ok: true, outsideKey: outsideKey(id, (results[5].results[0] as { gen: number }).gen) };
}
