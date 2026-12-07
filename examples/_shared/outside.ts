// copied from templates/stoppable-agent/src/index.ts at 42fdf3b
import type { Env } from './types';
export async function resource(env: Env,id: string) {
 const row=await env.DB.prepare('SELECT event_id FROM domain_runs WHERE id=?').bind(id).first<{event_id:string}>();
 return env.RESOURCE.get(env.RESOURCE.idFromName(env.KIND==='tickets' ? row?.event_id ?? 'unknown' : id));
}
export { outsideService } from '@seams/stop';
