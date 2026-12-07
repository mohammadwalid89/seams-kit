// copied from templates/stoppable-agent/src/index.ts at 42fdf3b
import { DurableObject } from 'cloudflare:workers';
import { outsideKey } from '@seams/stop';
import { createStatements } from './generations';
import { schema } from './d1-store';
import { resource } from './outside';
import { mem, sleep, type Env, type RunState } from './types';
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
        await (await resource(this.env,id)).arm(id, chase);
    }
    async arm(id: string, chase = false) {
        if (await this.allowed(id)) {
            await this.ctx.blockConcurrencyWhile(async () => {
                if (await this.allowed(id)) {
                    await this.ctx.storage.put(`chase:${id}`, true);
                    await this.ctx.storage.setAlarm(Date.now() + 60000);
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
    async complete(id: string): Promise<boolean> { throw Error('domain completion required'); }
    async wake() {
        await this.ctx.storage.setAlarm(Date.now() + 1000);
    }
    async alarm() {
        mem.alarm_runs.push(Date.now());
        const fault = this.env.TEST_HOOKS === '1' ? await this.ctx.storage.get<string>('alarm_fault') : undefined;
        if (fault === 'throw') throw Error('test alarm failure');
        if (fault === 'abort') this.ctx.abort('test alarm abort');
        await this.ctx.blockConcurrencyWhile(async () => {
            await this.ctx.storage.put('fires', (await this.ctx.storage.get<number>('fires') ?? 0) + 1);
            if ((await this.ctx.storage.list({ prefix: 'chase:' })).size)
                await this.ctx.storage.setAlarm(Date.now() + 60000);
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
                await (await this.env.LANE.get(key.slice(4))).terminate();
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
        await this.env.FINISHER.get(this.env.FINISHER.idFromName('finisher')).clearAlarm();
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
