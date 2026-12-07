import {DurableObject} from 'cloudflare:workers';

type Job={job_id:string;cycle_id:string;op_id:string;idem_key:string;state:'running'|'cancelled'|'done';started_at:number;ended_at?:number;duration_ms:number};
// A private Durable Object serializes submissions and fences for hosted templates.
export class OutsideJobs extends DurableObject {
  async fetch(request:Request):Promise<Response> {
    const url=new URL(request.url), path=url.pathname;
    const json=(body:unknown,status=200)=>Response.json(body,{status});
    const jobs=await this.ctx.storage.get<Job[]>('jobs')??[];
    const fences=await this.ctx.storage.get<string[]>('fences')??[];
    const now=Date.now();
    for(const job of jobs) if(job.state==='running'&&now-job.started_at>=job.duration_ms){job.state='done';job.ended_at=job.started_at+job.duration_ms;}
    if(request.method==='POST'&&path==='/jobs'){
      const body=await request.json<Partial<Job>>();
      if(typeof body.cycle_id!=='string'||typeof body.idem_key!=='string'||typeof body.op_id!=='string') return json({error:'invalid job'},400);
      if(fences.includes(body.cycle_id)) return json({error:'cycle fenced'},409);
      const old=jobs.find(j=>j.idem_key===body.idem_key);
      if(old) return json({job_id:old.job_id,deduplicated:true});
      const job:Job={job_id:crypto.randomUUID(),cycle_id:body.cycle_id,op_id:body.op_id,idem_key:body.idem_key,state:'running',started_at:now,duration_ms:Math.max(0,Math.min(Number(body.duration_ms)||0,3600000))};
      jobs.push(job);
      await this.ctx.storage.put('jobs',jobs);
      return json({job_id:job.job_id,deduplicated:false});
    }
    const match=/^\/cycles\/([^/]+)\/cancel$/.exec(path);
    if(request.method==='POST'&&match){
      const id=decodeURIComponent(match[1]);
      if(!fences.includes(id)) fences.push(id);
      const cancelled:string[]=[];
      for(const job of jobs) if(job.cycle_id===id&&job.state==='running'){job.state='cancelled';job.ended_at=now;cancelled.push(job.job_id);}
      await this.ctx.storage.put({fences,jobs});
      return json({ok:true,fenced:true,cancelled,running:[]});
    }
    if(request.method==='GET'&&(path==='/jobs-all'||path==='/running')){
      await this.ctx.storage.put('jobs',jobs);
      const id=url.searchParams.get('cycle');
      return json(jobs.filter(j=>j.cycle_id===id&&(path==='/jobs-all'||j.state==='running')));
    }
    return json({error:'not found'},404);
  }
}
