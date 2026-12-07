// copied from templates/stoppable-agent/src/index.ts at 42fdf3b
import { outsideService, outsideKey, type StopEnvironment } from '@seams/stop';
import { generationKeySQL } from './generations';
import { resource } from './outside';
import type { Env } from './types';
export async function schema(env: Env) {
    await env.DB.batch([
        'CREATE TABLE IF NOT EXISTS seams_runs(id TEXT PRIMARY KEY)',
        'CREATE TABLE IF NOT EXISTS seams_outside_fences(id TEXT PRIMARY KEY)',
        'CREATE TABLE IF NOT EXISTS seams_outside_generations(id TEXT PRIMARY KEY, gen INTEGER NOT NULL DEFAULT 0)',
        'CREATE TABLE IF NOT EXISTS seams_effects(id TEXT PRIMARY KEY, run_id TEXT, started INTEGER, completed INTEGER, revision TEXT)',
        'CREATE TABLE IF NOT EXISTS seams_blocks(id TEXT PRIMARY KEY, until INTEGER NOT NULL)',
        'CREATE TABLE IF NOT EXISTS seams_intents(id TEXT PRIMARY KEY, started INTEGER NOT NULL, block_until INTEGER, already_finished INTEGER DEFAULT 0, finished INTEGER DEFAULT 0, attempts INTEGER DEFAULT 0, next_attempt INTEGER DEFAULT 0)',
        'CREATE TABLE IF NOT EXISTS seams_receipts(id TEXT PRIMARY KEY, body TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS proof_scope(slot INTEGER PRIMARY KEY,run_id TEXT)',
        'CREATE TABLE IF NOT EXISTS domain_runs(id TEXT PRIMARY KEY,event_id TEXT,body TEXT,revision TEXT)',
        'CREATE TABLE IF NOT EXISTS example_gates(cycle TEXT,point TEXT,state TEXT,PRIMARY KEY(cycle,point))',
        'INSERT OR IGNORE INTO seams_outside_generations(id) SELECT id FROM seams_runs UNION SELECT id FROM seams_intents'
    ].map(sql => env.DB.prepare(sql)));
}
async function observedStatus(env: Env, id: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([(async () => (await (await env.LANE.get(id)).status()).status)(), new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(Error('workflow status timeout')), 1000);
            })]);
    }
    finally {
        if (timer !== undefined)
            clearTimeout(timer);
    }
}
export function adapters(env: Env): StopEnvironment {
    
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
                const first=await env.DB.prepare('SELECT started FROM seams_intents WHERE id=?').bind(r.runId).first<{started:number}>();
                Object.assign(r,{stop_requested_at:first?.started});
                // A reconciliation already in flight may outlive unblock/create. Save only
                // while its captured key still belongs to the current generation and intent.
                const current = `EXISTS(SELECT 1 FROM seams_outside_generations WHERE id=? AND (${generationKeySQL})=?) AND EXISTS(SELECT 1 FROM seams_intents WHERE id=?)`;
                await env.DB.batch([
                    env.DB.prepare(`INSERT INTO seams_receipts SELECT ?,? WHERE ${current} ON CONFLICT(id) DO UPDATE SET body=excluded.body WHERE json_extract(seams_receipts.body,'$.verdict')='stopping'`).bind(r.runId, JSON.stringify(r), r.runId, r.outsideKey, r.runId),
                    env.DB.prepare(`UPDATE seams_intents SET finished=MAX(finished,?) WHERE id=? AND ${current}`).bind(r.verdict === 'stopping' ? 0 : 1, r.runId, r.runId, r.outsideKey, r.runId)
                ]);
            } },
        workflow: { status: async (id) => (await (await env.LANE.get(id)).status()).status, terminate: async (id) => {
                const workflow=await env.LANE.get(id);
                try { await workflow.terminate(); }
                catch(error) { if(!['complete','terminated','errored'].includes((await workflow.status()).status))throw error; }
            } },
        resources: { cancel: async id => (await resource(env,id)).cancelResources(id), inventory: async id => (await resource(env,id)).resourceInventory(id) },
        outside: outsideService(env.JOB_SERVER, env.JOB_SECRET ?? ''),
        recovery: { schedule: async () => {
                await env.FINISHER.get(env.FINISHER.idFromName('finisher')).wake();
            } },
        effects: async (id, since, key = id) => {
            const jobs = await outsideService(env.JOB_SERVER, env.JOB_SECRET ?? '').jobs(key, AbortSignal.timeout(1000));
            const local = (await env.DB.prepare('SELECT * FROM seams_effects WHERE run_id=?').bind(id).all<{
                id: string;
                completed: number | null;
                revision: string | null;
            }>()).results;
            if (local.some(e => !e.completed))
                throw Error('Publication outcome pending');
            return { completed_during_stop: [...local.filter(e => (e.completed ?? 0) >= since || e.id.includes(':publication:')).map(e => ({ id: e.id, description: e.id.includes(':publication:') ? 'publication rev '+e.id.split(':publication:')[1] : env.KIND === 'tickets' ? 'tickets issued: completed, could not cancel' : 'notification: completed, could not cancel; irreversible' })), ...jobs.filter(j => j.state === 'done' && (j.ended_at ?? 0) >= since).map(j => ({ id: j.job_id, description: 'Outside job completed during stop' }))], revert_options: local.filter(e => e.revision).map(e => ({
                    id: e.revision!, description: e.revision === 'void_tickets' ? 'Void tickets and return seats only on explicit choice' : 'Publish a reviewed replacement revision', automatic: false
                })) };
        }
    };
}
