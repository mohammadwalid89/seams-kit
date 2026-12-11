// Test-only Worker for the Think 0.25.0 stop cases. Every /think route needs TEST_HOOKS=1.
import { getAgentByName } from 'agents';
import { stop } from '@seams/stop';
import { requestStop } from '@seams/think';
import { thinkAdapters, admit } from './seams';
import type { ThinkEnv } from './env';
import type { ThinkChat, RunConfig } from './agent';
export { ThinkChat } from './agent';
export { ThinkChatPkg } from './pkg-agent';
import type { Pkg } from './pkg-agent';
export { SlowSteps } from './workflow';
export { Finisher } from './finisher';

const json = (v: unknown, status = 200) => Response.json(v, { status });
async function workflowStatus(env: ThinkEnv, run: string) {
  try { return (await (await env.LANE.get(run)).status()).status; } catch (e) { return /not.?found/i.test(String(e)) ? 'none' : 'unknown'; }
}

export default {
  async fetch(req: Request, env: ThinkEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url), p = url.pathname;
    if (p === '/llms.txt') return new Response('Seams Think 0.25.0 stop test target (local, mock model)');
    if (env.TEST_HOOKS !== '1') return new Response('Not found', { status: 404 });
    if (env.ADMIN_TOKEN && req.headers.get('x-admin-token') !== env.ADMIN_TOKEN) return new Response('Unauthorized', { status: 401 });
    if (p === '/planner/inventory') return json({ alarm_scheduled: false, alarm_fires: 0, nonhib_sockets: 0, rpc_sessions: 0, sockets: [] });
    const m = p.match(/^\/think\/([A-Za-z0-9_.-]+)\/(start|stop|receipt|inventory|status|gate|evict)$/);
    if (!m) return new Response('Not found', { status: 404 });
    const run = m[1], action = m[2];
    const agent = async () => (await getAgentByName(env.RESOURCE as any, run)) as unknown as DurableObjectStub<ThinkChat>;
    // seams-pkg runs (named <case>-p-<rep>-<t> by the runner) live in their own class and use only @seams/think.
    if (/-p-\d+-[0-9a-z]+$/.test(run)) {
      const pkg = async () => (await getAgentByName(env.PKG as any, run)) as unknown as DurableObjectStub<Pkg> & Pkg;
      try {
        if (action === 'start') {
          const b = await req.json<{ arm: string; cfg: Omit<RunConfig, 'run' | 'arm'> }>();
          const r = await (await pkg()).start({ ...b.cfg, run, arm: b.arm });
          return json(r, r && typeof r === 'object' && 'refused' in r ? 409 : 200);
        }
        if (action === 'stop') {
          if (env.STOP_TOKEN && req.headers.get('authorization') !== `Bearer ${env.STOP_TOKEN}`) return new Response('Unauthorized', { status: 401 });
          const r = await requestStop(pkg, run);
          return json(r, r.verdict === 'stopping' ? 202 : 200);
        }
        if (action === 'receipt') return json((await (await pkg()).seamsReceipt(run)) ?? { state: 'none' });
        if (action === 'inventory') return json({ ...(await (await pkg()).inventory()), workflow: await workflowStatus(env, run) });
        if (action === 'status') return json({ status: await workflowStatus(env, run) });
        if (action === 'gate') return json(await (await pkg()).releaseGate());
        if (action === 'evict') { try { await (await pkg()).evict(); } catch (e) { return json({ evicted: true, error_seen: String(e).slice(0, 120) }); } return json({ evicted: false }); }
      } catch (e) { return json({ error: String(e).slice(0, 300) }, 500); }
      return new Response('Not found', { status: 404 });
    }
    try {
      if (action === 'start') {
        const b = await req.json<{ arm: RunConfig['arm']; cfg: Omit<RunConfig, 'run' | 'arm'> }>();
        let outsideKey: string | undefined;
        if (b.arm === 'seams') {
          const a = await admit(env, run);
          if (!('ok' in a)) return json(a, 409);
          outsideKey = a.outsideKey;
        }
        return json(await (await agent()).start({ ...b.cfg, run, arm: b.arm, ...(outsideKey ? { outsideKey } : {}) }));
      }
      if (action === 'stop') {
        const b = await req.json<{ arm: string; api?: string; submissionId?: string }>();
        if (b.arm === 'think-native') return json(await (await agent()).nativeStop(b.api ?? 'signal', b.submissionId));
        if (env.STOP_TOKEN && req.headers.get('authorization') !== `Bearer ${env.STOP_TOKEN}`) return new Response('Unauthorized', { status: 401 });
        const stopping = stop(thinkAdapters(env), run);
        ctx.waitUntil(stopping.then(() => {}, () => {}));
        const r = await stopping;
        return json(r, r.verdict === 'stopping' ? 202 : 200);
      }
      if (action === 'receipt') {
        const row = await env.DB.prepare('SELECT body FROM seams_receipts WHERE id=?').bind(run).first<{ body: string }>().catch(() => null);
        return json(JSON.parse(row?.body ?? '{"state":"none"}'));
      }
      if (action === 'inventory') return json({ ...(await (await agent()).inventory()), workflow: await workflowStatus(env, run) });
      if (action === 'status') return json({ status: await workflowStatus(env, run) });
      if (action === 'gate') return json(await (await agent()).releaseGate());
      if (action === 'evict') { try { await (await agent()).evict(); } catch (e) { return json({ evicted: true, error_seen: String(e).slice(0, 120) }); } return json({ evicted: false }); }
    } catch (e) { return json({ error: String(e).slice(0, 300) }, 500); }
    return new Response('Not found', { status: 404 });
  },
};
