// copied from templates/stoppable-agent/src/index.ts at 42fdf3b
import { stop } from '@seams/stop';
import { serve, schema as paritySchema } from '@seams/parity';
import { record } from '@seams/telemetry';
import { adapters, schema as baseSchema } from './d1-store';
import { resource } from './outside';
import { gateRoute } from './gates';
import { mem, type Env } from './types';
import {operator} from './operator';
async function schema(env:Env){await baseSchema(env);await env.DB.prepare(paritySchema).run();}
async function aggregate(env:Env){
 const scope=env.TEST_HOOKS==='1'?await env.DB.prepare('SELECT run_id FROM proof_scope WHERE slot=1').first<{run_id:string}>():null;
 const rows=scope?[{id:scope.run_id}]:(await env.DB.prepare('SELECT id FROM domain_runs').all<{id:string}>()).results;
 const items=await Promise.all(rows.map(async r=>{const object=await resource(env,r.id);const global=await object.inventory();const local=await object.resourceInventory(r.id);return {...global,alarm_scheduled:local.alarm_scheduled,sockets:global.sockets.filter(s=>s.task.startsWith(r.id+':'))};}));
 return {alarm_scheduled:items.some(i=>i.alarm_scheduled),alarm_fires:items.reduce((n,i)=>n+Number(i.alarm_fires),0),nonhib_sockets:items.reduce((n,i)=>n+i.nonhib_sockets,0),hib_sockets:items.reduce((n,i)=>n+i.hib_sockets,0),rpc_sessions:0,sockets:items.flatMap(i=>i.sockets)};
}
export async function proofAlias(req: Request, env: Env, create: (b:any)=>Promise<Response>, ctx?:ExecutionContext): Promise<Response> {
        const url = new URL(req.url), p = url.pathname, agent = env.AGENT.get(env.AGENT.idFromName('planner'));
        const body = async () => req.json<any>();
        await schema(env);
        if (p === '/llms.txt')
            return new Response('Seams synthetic agent');
        if (p.startsWith('/admin/')) {
            if (env.TEST_HOOKS !== '1')
                return new Response('Not found', { status: 404 });
            if (!operator(req,env))
                return new Response('Unauthorized', { status: 401 });
            if(p==='/admin/gate') return gateRoute(req,env);
            if(p==='/admin/rt6-release-audit'&&env.KIND==='tickets')
                return Response.json((await env.DB.prepare('SELECT * FROM release_audit ORDER BY rowid').all()).results);
            if (p === '/admin/reset') {
                for(const row of (await env.DB.prepare('SELECT id FROM domain_runs').all<{id:string}>()).results) await (await resource(env,row.id)).cancelResources(row.id);
                await env.DB.batch(['domain_runs','example_gates','seams_publication','proof_scope'].map(t=>env.DB.prepare(`DELETE FROM ${t}`)));
                await agent.reset();
                mem.alarm_runs = [];
                return Response.json({ ok: true });
            }
            if (p === '/admin/revision/current') {
                try {
                    return Response.json({ revision: (await env.DB.prepare('SELECT revision FROM seams_publication WHERE id=1').first<{
                            revision: string;
                        }>())?.revision ?? null });
                }
                catch {
                    return Response.json({ revision: null });
                }
            }
            if (p === '/admin/init')
                return Response.json({ ok: true });
            if (p === '/admin/hook') {
                if (req.method === 'POST') {
                    const b = await body();
                    if ('stall' in b)
                        mem.stall = b.stall;
                    if (b.planner) {
                        const scope=await env.DB.prepare('SELECT run_id FROM proof_scope WHERE slot=1').first<{run_id:string}>();
                        if(scope)await (await resource(env,scope.run_id)).hook(b.planner);
                        else await agent.hook(b.planner);
                    }
                }
                if(url.searchParams.get('planner')==='0')return Response.json(mem);
                try{return Response.json({...mem,planner:await aggregate(env)});}
                catch(error){return Response.json({...mem,planner_error:String(error)});}
            }
            return Response.json({ error: 'Unsupported hook in this template' }, { status: 422 });
        }
        if (p === '/planner/inventory')
            return Response.json(await aggregate(env));
        if (p === '/planner/ws') {
            if (!operator(req,env))
                return new Response('Unauthorized', { status: 401 });
            return (await resource(env,(url.searchParams.get('task')??'').split(':')[0])).fetch(new Request(new URL('/ws' + url.search, req.url), req));
        }
        if (p === '/planner/answer') {
            if (!operator(req,env))
                return new Response('Unauthorized', { status: 401 });
            const b = await body(), id = String(b.task).replace(/:supply$/, '');
            if (!await agent.allowed(id))
                return Response.json({ error: 'fenced' }, { status: 409 });
            await (await env.LANE.get(id)).sendEvent({ type: 'supply', payload: {} });
            return Response.json({ ok: true });
        }
        if (p === '/cycles' && req.method === 'POST') {
            return create(await body());
        }
        const m = p.match(/^\/cycles\/([^/]+)\/(stop|status|state|receipt|publish|unblock)$/);
        if (m) {
            const id = decodeURIComponent(m[1]), action = m[2];
            if (id.includes('~') || id.includes(':'))
                return Response.json({ error: 'invalid_cycle_id', reason: 'The outside-key separator ~ is reserved; use the logical cycle ID on Worker routes.' }, { status: 400 });
            if(env.TEST_HOOKS==='1'&&['state','stop'].includes(action))await env.DB.prepare('INSERT OR REPLACE INTO proof_scope VALUES(1,?)').bind(id).run();
            if (action === 'stop') {
                if ((env.TEST_HOOKS !== '1' && !env.STOP_TOKEN) ||
                    (env.STOP_TOKEN && req.headers.get('authorization') !== `Bearer ${env.STOP_TOKEN}`))
                    return new Response('Unauthorized', { status: 401 });
                const stopping=stop(adapters(env),id);
                ctx?.waitUntil(stopping.then(()=>{},()=>{}));
                const r=await stopping;
                if(env.KIND==='tickets'&&id.startsWith('RT6-'))
                    await env.DB.prepare('UPDATE release_audit SET receipt=? WHERE id=?').bind(JSON.stringify(r),id).run();
                return Response.json(r, { status: r.verdict === 'stopping' ? 202 : 200 });
            }
            if (action === 'receipt')
                return Response.json(JSON.parse((await env.DB.prepare('SELECT body FROM seams_receipts WHERE id=?').bind(id).first<{
                    body: string;
                }>())?.body ?? '{"state":"none"}'));
            if (action === 'state')
                return Response.json(await agent.state(id));
            if (action === 'unblock') {
                if (env.TEST_HOOKS !== '1')
                    return new Response('Not found', { status: 404 });
                if (!operator(req,env))
                    return new Response('Unauthorized', { status: 401 });
                await agent.unblock(id);
                return Response.json({ ok: true });
            }
            if (action === 'publish' && !operator(req,env))
                return new Response('Unauthorized', { status: 401 });
            try {
                const wf = await env.LANE.get(id);
                if (action === 'publish') {
                    await wf.sendEvent({ type: 'publish', payload: {} });
                    return Response.json({ ok: true });
                }
                return Response.json(await wf.status());
            }
            catch {
                return Response.json({ status: 'unknown' });
            }
        }
        if (p === '/' || p.startsWith('/plan') || p === '/.well-known/parity') {
            await env.DB.exec('CREATE TABLE IF NOT EXISTS seams_publication (id INTEGER PRIMARY KEY CHECK(id=1), revision TEXT NOT NULL, document TEXT NOT NULL, html TEXT NOT NULL, md TEXT NOT NULL, json TEXT NOT NULL)');
            return serve(env, req);
        }
        return new Response('Not found', { status: 404 });
    }
