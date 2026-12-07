// copied from templates/stoppable-agent/src/index.ts at 42fdf3b
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { resource } from './outside';
import type { Env, Params } from './types';
export class Cycle extends WorkflowEntrypoint<Env, Params> {
    async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
        const { cycle_id: id, outside_key: key } = event.payload;
        const faults = this.env.TEST_HOOKS === '1' ? event.payload.faults : undefined;
        const agent = () => this.env.AGENT.get(this.env.AGENT.idFromName('planner'));
        await step.do('supply', () => agent().request(id, !!faults?.f2));
        await step.waitForEvent('supply', { type: 'supply', timeout: '1 hour' });
        if (!await step.do('supply-close', () => agent().task(id, 'supply', 'done')))
            return;
        if (this.env.TEST_HOOKS === '1' && faults?.test_sleep_ms)
            await step.sleep('test sleep', faults.test_sleep_ms);
        await step.do('outside', { retries: {
                limit: 2, delay: '1 second', backoff: 'constant'
            } }, async () => {
            if (!await agent().allowed(id))
                return;
            for (let i = 0; i < 2; i++) {
                const r = await fetch(`${this.env.JOB_SERVER}/jobs`, { method: 'POST', body: JSON.stringify({
                        cycle_id: key, op_id: `${key}:${i}`, idem_key: `${key}:${i}`, duration_ms: this.env.TEST_HOOKS === '1' ? ((event.payload.faults as any)?.job_duration_ms ?? 60000) : 1500, kind: this.env.KIND === 'tickets' ? ['payment_auth','ticket_print'][i] : ['kitchen','drinks'][i]
                    }) });
                if (!r.ok)
                    throw Error(`outside ${r.status}`);
            }
            if (faults?.f3 && this.env.TEST_HOOKS === '1' && await agent().retryAttempt(id) <= 2)
                throw Error('test retry delay');
            await agent().task(id, 'reconcile', 'done');
        });
        await step.waitForEvent('publish', { type: 'publish', timeout: '1 hour' });
        for(let n=0;n<120;n++){
            const jobs=await step.do('outside-observe-'+n,async()=>{const r=await fetch(`${this.env.JOB_SERVER}/jobs-all?cycle=${encodeURIComponent(key)}`);if(!r.ok)throw Error('outside observation failed');return r.json<{state:string}[]>();});
            if(jobs.length===2&&jobs.every(j=>j.state==='done'))break;
            if(jobs.some(j=>j.state==='cancelled'))return;
            if(n===119)throw Error('outside completion unknown');
            await step.sleep('outside-wait-'+n,'1 second');
        }
        await step.do('publication', async () => {
            await (await resource(this.env,id)).complete(id);
        });
    }
}
