// Copy of examples/think-chat/src/finisher.ts with the product-lane adapters (no logic change).
import { DurableObject } from 'cloudflare:workers';
import { reconcile, outsideKey } from '@seams/stop';
import { schema } from '../../_shared/d1-store';
import type { Env } from '../../_shared/types';
import { laneAdapters } from './seams';
import type { LaneEnv } from './env';
async function finishPending(env: LaneEnv) {
  await schema(env as unknown as Env);
  const rows = (await env.DB.prepare('SELECT i.*,g.gen FROM seams_intents i JOIN seams_outside_generations g ON g.id=i.id WHERE finished=0').all<{
    id: string; gen: number; started: number; already_finished: number; block_until: number | null; attempts: number; next_attempt: number;
  }>()).results;
  for (const row of rows) {
    if (row.next_attempt > Date.now()) continue;
    const attempts = row.attempts + 1;
    await env.DB.prepare('UPDATE seams_intents SET attempts=?,next_attempt=? WHERE id=? AND finished=0').bind(attempts, Date.now() + Math.min(300000, 1000 * 2 ** Math.min(attempts, 20)), row.id).run();
    try {
      await reconcile(laneAdapters(env), { runId: row.id, outsideKey: outsideKey(row.id, row.gen), started: row.started, alreadyFinished: !!row.already_finished, ...(row.block_until ? { block: { blocked_until: row.block_until } } : {}) });
    } catch {}
  }
  return (await env.DB.prepare('SELECT MIN(next_attempt) AS next FROM seams_intents WHERE finished=0').first<{ next: number | null }>())?.next;
}
export class Finisher extends DurableObject<LaneEnv> {
  async wake() { const alarm = await this.ctx.storage.getAlarm(); if (alarm === null || alarm > Date.now() + 1000) await this.ctx.storage.setAlarm(Date.now() + 1000); }
  async clearAlarm() { await this.ctx.storage.deleteAlarm(); }
  async alarm() {
    try { const next = await finishPending(this.env); if (next != null) await this.ctx.storage.setAlarm(Math.max(Date.now() + 1000, next)); }
    catch { const n = (await this.ctx.storage.get<number>('errors') ?? 0) + 1; await this.ctx.storage.put('errors', n); await this.ctx.storage.setAlarm(Date.now() + Math.min(300000, 1000 * 2 ** Math.min(n, 20))); }
  }
}
