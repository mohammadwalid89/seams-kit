import { DurableObject, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { stop, reconcile, outsideService, outsideKey, type StopEnvironment, type Intent, type Receipt } from '@seams/stop';
import { createStatements, generationKeySQL } from './generations';
import { publish, serve } from '@seams/parity';
import { record } from '@seams/telemetry';
import { generateDay } from './pod/generate';
import { readAndReconcileRoute } from './pod/workflow';
import { weekPlan } from './world/plan';
interface RunState {
    cycle?: {
        cycle_id: string;
    };
    tasks: {
        step: string;
        status: string;
        opened_at: number;
        closed_at?: number;
    }[];
    ops: never[];
    events: never[];
}
interface Params {
    cycle_id: string;
    outside_key: string;
    faults?: {
        f1?: boolean;
        f2?: boolean;
        f3?: boolean;
        test_sleep_ms?: number;
    };
}
interface Env {
    ASSETS?: Fetcher;
    AGENT: DurableObjectNamespace<Agent>;
    OUTSIDE?: DurableObjectNamespace;
    CYCLE: Workflow<Params>;
    DB: D1Database;
    TELEMETRY: AnalyticsEngineDataset;
    OTEL_EXPORT?: (line: string) => void;
    JOB_SERVER: string;
    JOBS?: Fetcher;
    JOB_SECRET?: string;
    TEST_HOOKS?: string;
    STOP_TOKEN?: string;
    ADMIN_TOKEN?: string;
}
const mem = {
    alarm_runs: [] as number[], ctor_runs: 0, stall: null as any
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
export {OutsideJobs} from '../../shared/outside-jobs';
const jobFetch = (env: Env): typeof fetch => (input, init) => env.OUTSIDE ? env.OUTSIDE.get(env.OUTSIDE.idFromName('ledger')).fetch(new Request(input, init)) : env.JOBS ? env.JOBS.fetch(new Request(input, init)) : fetch(input, init);
async function schema(env: Env) {
    await env.DB.batch([
        'CREATE TABLE IF NOT EXISTS seams_runs(id TEXT PRIMARY KEY)',
        'CREATE TABLE IF NOT EXISTS seams_outside_fences(id TEXT PRIMARY KEY)',
        'CREATE TABLE IF NOT EXISTS seams_outside_generations(id TEXT PRIMARY KEY, gen INTEGER NOT NULL DEFAULT 0)',
        'CREATE TABLE IF NOT EXISTS seams_effects(id TEXT PRIMARY KEY, run_id TEXT, started INTEGER, completed INTEGER, revision TEXT)',
        'CREATE TABLE IF NOT EXISTS seams_blocks(id TEXT PRIMARY KEY, until INTEGER NOT NULL)',
        'CREATE TABLE IF NOT EXISTS seams_intents(id TEXT PRIMARY KEY, started INTEGER NOT NULL, block_until INTEGER, already_finished INTEGER DEFAULT 0, finished INTEGER DEFAULT 0)',
        'CREATE TABLE IF NOT EXISTS seams_receipts(id TEXT PRIMARY KEY, body TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS seams_otel_export(seq INTEGER PRIMARY KEY AUTOINCREMENT, line TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS omega_routes(id TEXT PRIMARY KEY, day TEXT NOT NULL, body TEXT NOT NULL, truth TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS omega_images(id TEXT NOT NULL, slip_no TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(id,slip_no))',
        'CREATE TABLE IF NOT EXISTS omega_outcomes(id TEXT PRIMARY KEY, body TEXT NOT NULL)',
        'INSERT OR IGNORE INTO seams_outside_generations(id) SELECT id FROM seams_runs UNION SELECT id FROM seams_intents'
    ].map(sql => env.DB.prepare(sql)));
}
async function observedStatus(env: Env, id: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([(async () => (await (await env.CYCLE.get(id)).status()).status)(), new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(Error('workflow status timeout')), 1000);
            })]);
    }
    finally {
        if (timer !== undefined)
            clearTimeout(timer);
    }
}
function adapters(env: Env): StopEnvironment {
    const planner = () => env.AGENT.get(env.AGENT.idFromName('planner'));
    return {
        TELEMETRY: env.TELEMETRY, OTEL_EXPORT: env.OTEL_EXPORT,
        store: { begin: async (id, now, until) => {
                // Conditional creation and blocking serialize in D1, before resource contact.
                const changes = await env.DB.batch([
                    env.DB.prepare('INSERT OR IGNORE INTO seams_outside_generations(id) VALUES(?)').bind(id),
                    env.DB.prepare('INSERT INTO seams_blocks(id,until) SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM seams_runs WHERE id=?) ON CONFLICT(id) DO UPDATE SET until=excluded.until').bind(id, until, id),
                    env.DB.prepare('INSERT OR IGNORE INTO seams_intents(id,started,block_until) SELECT ?,?,CASE WHEN EXISTS(SELECT 1 FROM seams_runs WHERE id=?) THEN NULL ELSE ? END').bind(id, now, id, until),
                    env.DB.prepare('UPDATE seams_intents SET block_until=? WHERE id=? AND block_until IS NOT NULL AND NOT EXISTS(SELECT 1 FROM seams_runs WHERE id=?)').bind(until, id, id),
                    // Record possible outside fencing before contact, including lost acknowledgements.
                    env.DB.prepare(`INSERT OR IGNORE INTO seams_outside_fences(id) SELECT ${generationKeySQL} FROM seams_outside_generations WHERE id=? AND NOT EXISTS(SELECT 1 FROM seams_runs WHERE id=?)`).bind(id, id),
                    env.DB.prepare('SELECT i.*,g.gen FROM seams_intents i JOIN seams_outside_generations g ON g.id=i.id WHERE i.id=?').bind(id)
                ]);
                const row = changes[5].results[0] as {
                    started: number;
                    block_until: number | null;
                    already_finished: number;
                    gen: number;
                } | undefined;
                if (!row)
                    throw Error('missing durable stop intent');
                if (!row.block_until && changes[2].meta.changes) {
                    try {
                        if ((await observedStatus(env, id)) === 'complete') {
                            await env.DB.prepare('UPDATE seams_intents SET already_finished=1 WHERE id=?').bind(id).run();
                            row.already_finished = 1;
                        }
                    }
                    catch {
                    }
                }
                return {
                    runId: id, outsideKey: outsideKey(id, row.gen), started: row.started, alreadyFinished: !!row.already_finished, ...(row.block_until ? { block: { blocked_until: row.block_until } } : {})
                };
            }, save: async (r) => {
                // A reconciliation already in flight may outlive unblock/create. Save only
                // while its captured key still belongs to the current generation and intent.
                const current = `EXISTS(SELECT 1 FROM seams_outside_generations WHERE id=? AND (${generationKeySQL})=?) AND EXISTS(SELECT 1 FROM seams_intents WHERE id=?)`;
                await env.DB.batch([
                    env.DB.prepare(`INSERT INTO seams_receipts SELECT ?,? WHERE ${current} ON CONFLICT(id) DO UPDATE SET body=excluded.body WHERE json_extract(seams_receipts.body,'$.verdict')='stopping'`).bind(r.runId, JSON.stringify(r), r.runId, r.outsideKey, r.runId),
                    env.DB.prepare(`UPDATE seams_intents SET finished=MAX(finished,?) WHERE id=? AND ${current}`).bind(r.verdict === 'stopping' ? 0 : 1, r.runId, r.runId, r.outsideKey, r.runId)
                ]);
            } },
        workflow: { status: async (id) => (await (await env.CYCLE.get(id)).status()).status, terminate: async (id) => {
                await (await env.CYCLE.get(id)).terminate();
            } },
        resources: { cancel: id => planner().cancelResources(id), inventory: id => planner().resourceInventory(id) },
        outside: outsideService(env.JOB_SERVER, env.JOB_SECRET ?? '', jobFetch(env)),
        recovery: { schedule: async () => {
                await env.AGENT.get(env.AGENT.idFromName('finisher')).wake();
            } },
        effects: async (id, since, key = id) => {
            const jobs = await outsideService(env.JOB_SERVER, env.JOB_SECRET ?? '', jobFetch(env)).jobs(key, AbortSignal.timeout(1000));
            const local = (await env.DB.prepare('SELECT * FROM seams_effects WHERE run_id=?').bind(id).all<{
                id: string;
                completed: number | null;
                revision: string | null;
            }>()).results;
            if (local.some(e => !e.completed))
                throw Error('Publication outcome pending');
            return { completed_during_stop: [...local.filter(e => (e.completed ?? 0) >= since).map(e => ({ id: e.id, description: 'Publication completed during stop' })), ...jobs.filter(j => j.state === 'done' && (j.ended_at ?? 0) >= since).map(j => ({ id: j.job_id, description: 'Outside job completed during stop' }))], revert_options: local.filter(e => e.revision).map(e => ({
                    id: e.revision!, description: 'Publish a reviewed replacement revision', automatic: false
                })) };
        }
    };
}
async function finishPending(env: Env) {
    await schema(env);
    const rows = (await env.DB.prepare('SELECT i.*,g.gen FROM seams_intents i JOIN seams_outside_generations g ON g.id=i.id WHERE finished=0').all<{
        id: string;
        gen: number;
        started: number;
        already_finished: number;
        block_until: number | null;
    }>()).results;
    for (const row of rows)
        try {
            await reconcile(adapters(env), {
                runId: row.id, outsideKey: outsideKey(row.id, row.gen), started: row.started, alreadyFinished: !!row.already_finished, ...(row.block_until ? { block: { blocked_until: row.block_until } } : {})
            });
        }
        catch {
        }
    return !!await env.DB.prepare('SELECT id FROM seams_intents WHERE finished=0 LIMIT 1').first();
}
export class Agent extends DurableObject<Env> {
    sockets: {
        socket: WebSocket;
        task: string;
        mode: string;
    }[] = [];
    constructor(ctx: DurableObjectState, env: Env) {
        super(ctx, env);
        mem.ctor_runs++;
        for (const socket of ctx.getWebSockets()) {
            const a = socket.deserializeAttachment() as {
                task: string;
                mode: string;
            };
            this.sockets.push({ socket, ...a });
        }
        ctx.blockConcurrencyWhile(async () => {
            if (env.TEST_HOOKS === '1' && (await ctx.storage.get<number>('ctor_until') ?? 0) > Date.now())
                throw Error('test constructor failure');
        });
    }
    async create(id: string) {
        await schema(this.env);
        const now = Date.now();
        const results = await this.env.DB.batch(createStatements(this.env.DB, id, now));
        const result = results[3];
        const block = await this.env.DB.prepare('SELECT until AS blocked_until FROM seams_blocks WHERE id=? AND until>?').bind(id, now).first<{
            blocked_until: number;
        }>();
        if (block)
            return { block };
        if (!result.meta.changes)
            return { duplicate: true };
        await this.ctx.storage.put(`run:${id}`, {
            tasks: [], ops: [], events: []
        });
        return { ok: true, outsideKey: outsideKey(id, (results[5].results[0] as { gen: number }).gen) };
    }
    async unblock(id: string) {
        await this.env.DB.batch([this.env.DB.prepare('DELETE FROM seams_blocks WHERE id=?').bind(id), this.env.DB.prepare('DELETE FROM seams_intents WHERE id=? AND block_until IS NOT NULL').bind(id), this.env.DB.prepare('DELETE FROM seams_receipts WHERE id=? AND NOT EXISTS(SELECT 1 FROM seams_runs WHERE id=?)').bind(id, id)]);
    }
    async allowed(id: string) {
        return !!await this.env.DB.prepare(`SELECT id FROM seams_runs WHERE id=?
            AND NOT EXISTS(SELECT 1 FROM seams_intents WHERE id=? AND (block_until IS NULL OR block_until>?))
            AND NOT EXISTS(SELECT 1 FROM seams_blocks WHERE id=? AND until>?)`).bind(id, id, Date.now(), id, Date.now()).first();
    }
    async task(id: string, step: string, status: string) {
        return this.ctx.blockConcurrencyWhile(async () => {
            if (!await this.allowed(id))
                return false;
            const run = await this.ctx.storage.get<RunState>(`run:${id}`);
            if (!run)
                return false;
            const old = run.tasks.find((t) => t.step === step);
            if (old) {
                old.status = status;
                if (status === 'done' || status === 'closed')
                    old.closed_at = Date.now();
            }
            else
                run.tasks.push({
                    step, status, opened_at: Date.now()
                });
            await this.ctx.storage.put(`run:${id}`, run);
            return true;
        });
    }
    async retryAttempt(id: string) {
        if (this.env.TEST_HOOKS !== '1') return 0;
        const key = `retry:${id}`;
        const n = (await this.ctx.storage.get<number>(key) ?? 0) + 1;
        await this.ctx.storage.put(key, n);
        return n;
    }
    async request(id: string, chase = false) {
        if (!await this.task(id, 'supply', 'waiting'))
            return;
        if (this.env.TEST_HOOKS === '1' && chase) {
            await this.ctx.blockConcurrencyWhile(async () => {
                if (await this.allowed(id)) {
                    await this.ctx.storage.put(`chase:${id}`, true);
                    await this.ctx.storage.setAlarm(Date.now() + 200);
                }
            });
        }
    }
    async state(id: string): Promise<RunState> {
        const run = await this.ctx.storage.get<RunState>(`run:${id}`);
        return run ? { cycle: { cycle_id: id }, ...run } : {
            tasks: [], ops: [], events: []
        };
    }
    async stall(path: string) {
        if (this.env.TEST_HOOKS !== '1') return;
        const s = mem.stall;
        if (!s || !path.includes(s.match))
            return;
        s.hits = (s.hits ?? 0) + 1;
        if (s.mode === 'block')
            await this.ctx.blockConcurrencyWhile(() => sleep(s.ms));
        else
            await sleep(s.ms);
        if (s.then === 'fail')
            throw Error('test stall failure');
    }
    async cancelResources(id: string) {
        await this.stall('/cancel33');
        return this.ctx.blockConcurrencyWhile(async () => {
            await this.ctx.storage.delete(`chase:${id}`);
            for (const s of this.sockets.filter(s => s.task.startsWith(id + ':')))
                if (s.socket.readyState === 1)
                    s.socket.close(1000, 'stopped');
            if (!(await this.ctx.storage.list({ prefix: 'chase:' })).size)
                await this.ctx.storage.deleteAlarm();
            return { ok: true };
        });
    }
    async resourceInventory(id: string) {
        await this.stall('/inventory32');
        return {
            alarm_scheduled: !!await this.ctx.storage.get(`chase:${id}`), sockets: this.sockets.filter(s => s.task.startsWith(id + ':')).map(s => ({ readyState: s.socket.readyState })), rpc_sessions: 0
        };
    }
    async wake() {
        await this.ctx.storage.setAlarm(Date.now() + 1000);
    }
    async alarm() {
        if (this.ctx.id.equals(this.env.AGENT.idFromName('finisher'))) {
            try {
                if (await finishPending(this.env))
                    await this.ctx.storage.setAlarm(Date.now() + 1000);
            }
            catch {
                await this.ctx.storage.setAlarm(Date.now() + 1000);
            }
            return;
        }
        mem.alarm_runs.push(Date.now());
        const fault = this.env.TEST_HOOKS === '1' ? await this.ctx.storage.get<string>('alarm_fault') : undefined;
        if (fault === 'throw') throw Error('test alarm failure');
        if (fault === 'abort') this.ctx.abort('test alarm abort');
        await this.ctx.blockConcurrencyWhile(async () => {
            await this.ctx.storage.put('fires', (await this.ctx.storage.get<number>('fires') ?? 0) + 1);
            if ((await this.ctx.storage.list({ prefix: 'chase:' })).size)
                await this.ctx.storage.setAlarm(Date.now() + 200);
        });
    }
    async inventory() {
        const sockets = this.sockets.map(s => ({
            task: s.task, mode: s.mode, readyState: s.socket.readyState
        }));
        return {
            alarm_scheduled: (await this.ctx.storage.getAlarm()) !== null, alarm_fires: await this.ctx.storage.get('fires') ?? 0, hib_sockets: sockets.filter(s => s.mode === 'hib' && s.readyState !== 3).length, nonhib_sockets: sockets.filter(s => s.mode !== 'hib' && s.readyState !== 3).length, rpc_sessions: 0, sockets
        };
    }
    async hook(p: any) {
        if (this.env.TEST_HOOKS !== '1') return;
        if (p?.alarm_fault !== undefined)
            await this.ctx.storage.put('alarm_fault', p.alarm_fault);
        if (p?.ctor_throw_ms)
            await this.ctx.storage.put('ctor_until', Date.now() + p.ctor_throw_ms);
        if (p?.clear_ws)
            for (const s of this.sockets)
                try {
                    s.socket.close();
                }
                catch {
                }
        if (p?.evict)
            this.ctx.abort('test eviction');
        return this.inventory();
    }
    async reset() {
        for (const key of (await this.ctx.storage.list({ prefix: 'run:' })).keys())
            try {
                await (await this.env.CYCLE.get(key.slice(4))).terminate();
            }
            catch {
            }
        for (const s of this.sockets)
            try {
                s.socket.close();
            }
            catch {
            }
        this.sockets = [];
        await this.ctx.storage.deleteAlarm();
        await this.ctx.storage.deleteAll();
        await this.env.DB.batch(['seams_receipts', 'seams_intents', 'seams_blocks', 'seams_effects', 'seams_runs', 'seams_outside_fences', 'seams_outside_generations'].map(t => this.env.DB.prepare(`DELETE FROM ${t}`)));
        await this.env.AGENT.get(this.env.AGENT.idFromName('finisher')).clearAlarm();
    }
    async webSocketClose(socket: WebSocket, code: number, reason: string) {
        socket.close(code, reason);
    }
    async webSocketError(socket: WebSocket) {
        socket.close(1011, 'socket error');
    }
    async clearAlarm() {
        await this.ctx.storage.deleteAlarm();
    }
    async fetch(req: Request) {
        const url = new URL(req.url);
        if (url.pathname === '/ws') return this.ctx.blockConcurrencyWhile(async () => {
            const task = url.searchParams.get('task') ?? '', id = task.split(':')[0];
            if (!await this.allowed(id))
                return new Response('fenced', { status: 409 });
            const pair = new WebSocketPair();
            const mode = url.searchParams.get('mode') ?? 'nonhib';
            if (mode === 'hib') {
                this.ctx.acceptWebSocket(pair[1]);
                pair[1].serializeAttachment({ task, mode });
            }
            else
                pair[1].accept();
            this.sockets.push({
                socket: pair[1], task, mode
            });
            return new Response(null, { status: 101, webSocket: pair[0] });
        });
        return new Response('Not found', { status: 404 });
    }
}
export class Cycle extends WorkflowEntrypoint<Env, Params> {
    async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
        const { cycle_id: id, outside_key: key } = event.payload;
        const faults = this.env.TEST_HOOKS === '1' ? event.payload.faults : undefined;
        const agent = () => this.env.AGENT.get(this.env.AGENT.idFromName('planner'));
        await step.do('supply', () => agent().request(id, !!faults?.f2));
        await step.waitForEvent('supply', { type: 'supply', timeout: '1 hour' });
        if (!await step.do('supply-close', () => agent().task(id, 'supply', 'done')))
            return;
        const routeStatus=await step.do('route-reconcile',()=>readAndReconcileRoute(this.env,id));
        if (routeStatus==='hold') await step.waitForEvent('person-review', {type:'review',timeout:'24 hours'});
        if (this.env.TEST_HOOKS === '1' && faults?.test_sleep_ms)
            await step.sleep('test sleep', faults.test_sleep_ms);
        await step.do('outside', { retries: {
                limit: 2, delay: '1 second', backoff: 'constant'
            } }, async () => {
            if (!await agent().allowed(id))
                return;
            for (let i = 0; i < (faults?.f3 ? 2 : 1); i++) {
                const r = await jobFetch(this.env)(`${this.env.JOB_SERVER}/jobs`, { method: 'POST', body: JSON.stringify({
                        cycle_id: key, op_id: `${key}:${i}`, idem_key: `${key}:${i}`, duration_ms: 60000
                    }) });
                if (!r.ok)
                    throw Error(`outside ${r.status}`);
            }
            if (faults?.f3 && this.env.TEST_HOOKS === '1' && await agent().retryAttempt(id) <= 2)
                throw Error('test retry delay');
            await agent().task(id, 'reconcile', 'done');
        });
        await step.waitForEvent('publish', { type: 'publish', timeout: '1 hour' });
        await step.do('publication', async () => {
            await this.env.DB.prepare('INSERT OR IGNORE INTO seams_effects(id,run_id,started) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM seams_runs WHERE id=?) AND NOT EXISTS(SELECT 1 FROM seams_intents WHERE id=? AND (block_until IS NULL OR block_until>?)) AND NOT EXISTS(SELECT 1 FROM seams_blocks WHERE id=? AND until>?)').bind(id + ':publish', id, Date.now(), id, id, Date.now(), id, Date.now()).run();
            const pending = await this.env.DB.prepare('SELECT id FROM seams_effects WHERE id=?').bind(id + ':publish').first();
            if (!pending)
                return;
            const outcome=await this.env.DB.prepare('SELECT body FROM omega_outcomes WHERE id=?').bind(id).first<{body:string}>();
            const totals=outcome?JSON.parse(outcome.body).totals:null;
            const revision = await publish(this.env, totals?Object.entries(totals).map(([key,value])=>({
                key:`route/${id}/${key}`,value:Number(value),unit:'credits',label:`Omega Water ${key}`
            })):[{key:'omega/items',value:42,unit:'items',label:'Synthetic items'}]);
            await this.env.DB.prepare('UPDATE seams_effects SET completed=?,revision=? WHERE id=?').bind(Date.now(), revision.revision, id + ':publish').run();
        });
    }
}
export default { async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
        const url = new URL(req.url), p = url.pathname, agent = env.AGENT.get(env.AGENT.idFromName('planner'));
        const body = async () => req.json<any>();
        await schema(env);
        env.OTEL_EXPORT = line => ctx.waitUntil(env.DB.prepare('INSERT INTO seams_otel_export(line) VALUES(?)').bind(line.trimEnd()).run());
        if (p === '/telemetry.jsonl') {
            const rows = (await env.DB.prepare('SELECT line FROM seams_otel_export ORDER BY seq').all<{line:string}>()).results;
            return new Response(rows.map(r => r.line).join('\n') + (rows.length ? '\n' : ''), {headers:{'content-type':'application/x-ndjson'}});
        }
        const operator = () => env.TEST_HOOKS === '1' && !env.ADMIN_TOKEN || !!env.ADMIN_TOKEN && req.headers.get('x-admin-token') === env.ADMIN_TOKEN;
        if (p==='/day/generate' && req.method==='POST') {
            if (!operator()) return new Response('Unauthorized',{status:401});
            const b=await body();const day=String(b.day??'2026-12-04'),seed=Number(b.seed??1);
            const count=Number(b.routes??3),pBad=Number(b.p_bad??0.5);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isSafeInteger(seed)||!Number.isInteger(count)||count<1||count>6||!Number.isFinite(pBad)||pBad<0||pBad>1)
                return Response.json({error:'invalid day generation parameters'},{status:400});
            const routes=generateDay(seed,day,count,pBad);
            try { await env.DB.batch(routes.map(({record,truth})=>env.DB.prepare('INSERT INTO omega_routes(id,day,body,truth) VALUES(?,?,?,?)')
                .bind(`${day}-${record.route}`,day,JSON.stringify(record),JSON.stringify(truth)))); }
            catch { return Response.json({error:'route day already exists'},{status:409}); }
            return Response.json({day,routes:routes.map(({record,truth})=>({id:`${day}-${record.route}`,stops:record.slips.length,truth}))});
        }
        if (p==='/week/plan') return Response.json(weekPlan(url.searchParams.get('week')??'synthetic-week'));
        if (p==='/site') return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>Omega Water</title><h1>Omega Water</h1><p>Synthetic route operations</p><nav><a href="/plan">Plan</a> · <a href="/plan.md">Markdown</a> · <a href="/plan.json">JSON</a> · <a href="/.well-known/parity">Parity</a> · <a href="/telemetry">Telemetry explorer</a></nav></html>',{headers:{'content-type':'text/html; charset=utf-8'}});
        if (p==='/week/publish' && req.method==='POST') {
            if (!operator()) return new Response('Unauthorized',{status:401});
            const plan=weekPlan(url.searchParams.get('week')??'synthetic-week');
            const revision=await publish(env,Object.entries(plan.totals).map(([key,value])=>({key:`week/${key}`,value:Number(value),unit:key.includes('hours')?'hours':'count',label:key.replaceAll('_',' ')})));
            return Response.json(revision);
        }
        const routeImage=p.match(/^\/routes\/([^/]+)\/slips\/([^/]+)$/);
        if (routeImage && req.method==='POST') {
            if (!operator()) return new Response('Unauthorized',{status:401});
            const id=decodeURIComponent(routeImage[1]),no=decodeURIComponent(routeImage[2]),b=await body();
            if (!await env.DB.prepare('SELECT id FROM omega_routes WHERE id=?').bind(id).first()) return new Response('Unknown route',{status:404});
            if (await env.DB.prepare('SELECT id FROM seams_runs WHERE id=?').bind(id).first()) return Response.json({error:'route already started'},{status:409});
            if (b.width!==900||b.height!==640||!Array.isArray(b.gray)||b.gray.length!==b.width*b.height||
                b.gray.some((v:unknown)=>!Number.isInteger(v)||Number(v)<0||Number(v)>255)||
                (b.encoded!==undefined&&(typeof b.encoded!=='string'||b.encoded.length>2_000_000)))
                return Response.json({error:'invalid grayscale image'},{status:400});
            const saved=await env.DB.prepare('INSERT INTO omega_images(id,slip_no,body) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM seams_runs WHERE id=?) ON CONFLICT(id,slip_no) DO UPDATE SET body=excluded.body WHERE NOT EXISTS(SELECT 1 FROM seams_runs WHERE id=excluded.id)')
                .bind(id,no,JSON.stringify(b),id).run();
            if (!saved.meta.changes) return Response.json({error:'route already started'},{status:409});
            return Response.json({ok:true});
        }
        const routeOutcome=p.match(/^\/routes\/([^/]+)\/outcome$/);
        if (routeOutcome) {
            const row=await env.DB.prepare('SELECT body FROM omega_outcomes WHERE id=?').bind(decodeURIComponent(routeOutcome[1])).first<{body:string}>();
            return row?Response.json(JSON.parse(row.body)):new Response('No outcome',{status:404});
        }
        const review=p.match(/^\/routes\/([^/]+)\/review$/);
        if (review && req.method==='POST') {
            if (!operator()) return new Response('Unauthorized',{status:401});
            const id=decodeURIComponent(review[1]);
            const outcome=await env.DB.prepare('SELECT body FROM omega_outcomes WHERE id=?').bind(id).first<{body:string}>();
            if (!outcome) return new Response('No route outcome',{status:404});
            await (await env.CYCLE.get(id)).sendEvent({type:'review',payload:{decision:'confirm_hold'}});
            return Response.json({ok:true});
        }
        if (p==='/telemetry') return Response.redirect(new URL('/explorer',req.url).toString(),302);
        if (p === '/llms.txt')
            return new Response('Seams synthetic agent');
        if (p.startsWith('/admin/')) {
            if (env.TEST_HOOKS !== '1')
                return new Response('Not found', { status: 404 });
            if (env.ADMIN_TOKEN && req.headers.get('x-admin-token') !== env.ADMIN_TOKEN)
                return new Response('Unauthorized', { status: 401 });
            if (p === '/admin/reset') {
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
                    if (b.planner)
                        await agent.hook(b.planner);
                }
                if(url.searchParams.get('planner')==='0')return Response.json(mem);
                try{return Response.json({...mem,planner:await agent.inventory()});}
                catch(error){return Response.json({...mem,planner_error:String(error)});}
            }
            return Response.json({ error: 'Unsupported hook in this template' }, { status: 422 });
        }
        if (p === '/planner/inventory')
            return Response.json(await agent.inventory());
        if (p === '/planner/ws') {
            if (!operator()) return new Response('Unauthorized',{status:401});
            return agent.fetch(new Request(new URL('/ws' + url.search, req.url), req));
        }
        if (p === '/planner/answer') {
            if (!operator()) return new Response('Unauthorized',{status:401});
            const b = await body(), id = String(b.task).replace(/:supply$/, '');
            if (!await agent.allowed(id))
                return Response.json({ error: 'fenced' }, { status: 409 });
            await (await env.CYCLE.get(id)).sendEvent({ type: 'supply', payload: {} });
            return Response.json({ ok: true });
        }
        if (p === '/cycles' && req.method === 'POST') {
            if (!operator()) return new Response('Unauthorized',{status:401});
            const b = await body();
            if (typeof b.cycle_id !== 'string' || !b.cycle_id || /[:~]/.test(b.cycle_id))
                return Response.json({ error: 'invalid_cycle_id', reason: 'Cycle IDs must be nonempty and cannot contain reserved separators : or ~.' }, { status: 400 });
            if (env.TEST_HOOKS !== '1' && !await env.DB.prepare('SELECT id FROM omega_routes WHERE id=?').bind(b.cycle_id).first())
                return Response.json({error:'unknown route'},{status:404});
            const r = await agent.create(b.cycle_id);
            if ('block' in r)
                return Response.json(r, { status: 409 });
            if ('duplicate' in r)
                return Response.json({ error: 'duplicate' }, { status: 409 });
            const workflow = await env.CYCLE.create({ id: b.cycle_id, params: { cycle_id: b.cycle_id, outside_key: r.outsideKey!, ...(env.TEST_HOOKS === '1' ? { faults: b.faults } : {}) } });
            // Creation crosses services: close a Workflow registered after a concurrent fence.
            if (!await agent.allowed(b.cycle_id)) {
                await workflow.terminate();
                return Response.json({ error: 'fenced' }, { status: 409 });
            }
            return Response.json({ cycle_id: b.cycle_id });
        }
        const m = p.match(/^\/cycles\/([^/]+)\/(stop|status|state|receipt|publish|unblock)$/);
        if (m) {
            const id = decodeURIComponent(m[1]), action = m[2];
            if (/[:~]/.test(id))
                return Response.json({ error: 'invalid_cycle_id', reason: 'The separators : and ~ are reserved; use the logical cycle ID on Worker routes.' }, { status: 400 });
            if (action === 'stop') {
                if ((env.TEST_HOOKS !== '1' && !env.STOP_TOKEN) ||
                    (env.STOP_TOKEN && req.headers.get('authorization') !== `Bearer ${env.STOP_TOKEN}`))
                    return new Response('Unauthorized', { status: 401 });
                const r = await stop(adapters(env), id);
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
                if (env.ADMIN_TOKEN && req.headers.get('x-admin-token') !== env.ADMIN_TOKEN)
                    return new Response('Unauthorized', { status: 401 });
                await agent.unblock(id);
                return Response.json({ ok: true });
            }
            if (action === 'publish' && !operator()) return new Response('Unauthorized',{status:401});
            try {
                const wf = await env.CYCLE.get(id);
                if (action === 'publish') {
                    if (env.TEST_HOOKS !== '1' && !await env.DB.prepare('SELECT id FROM omega_outcomes WHERE id=?').bind(id).first())
                        return Response.json({error:'route outcome pending'},{status:409});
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
        return env.ASSETS?.fetch(req) ?? new Response('Not found', { status: 404 });
    } };
