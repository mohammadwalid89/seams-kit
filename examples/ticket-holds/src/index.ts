import { schema } from '../../_shared/d1-store';
import { validId,invalidId } from '../../_shared/ids';
import { proofAlias } from '../../_shared/proof-alias';
import { operator } from '../../_shared/operator';
import { inventory,domainSchema,publishAvailability,serveAvailability } from './availability';
import type { Env } from '../../_shared/types';
export { Agent } from '../../_shared/agent';
export { Finisher } from '../../_shared/finisher';
export { EventInventory } from './event-inventory';
export { HoldLane } from './hold-lane';
export default {async fetch(req:Request,env:Env,ctx:ExecutionContext):Promise<Response>{
 try{
  await schema(env);await domainSchema(env);
  const u=new URL(req.url),p=u.pathname,planner=env.AGENT.get(env.AGENT.idFromName('planner'));
  const admin=env.TEST_HOOKS==='1'&&(!env.ADMIN_TOKEN||req.headers.get('x-admin-token')===env.ADMIN_TOKEN);
  const init=async(event:string,capacity:number)=>{
   if(!validId(event))return invalidId();if(!Number.isSafeInteger(capacity)||capacity<1||capacity>10000)return Response.json({error:'invalid capacity'},{status:400});
   const result=await inventory(env,event).init(capacity,event);
   if('error'in result)return Response.json(result,{status:409});
   await env.DB.prepare('INSERT OR IGNORE INTO events VALUES(?,?)').bind(event,capacity).run();await publishAvailability(env);return Response.json(result);
  };
  const em=p.match(/^\/events\/([^/]+)\/init$/);
  if(em&&req.method==='POST'){
   if(!operator(req,env))return new Response('Unauthorized',{status:401});
   return init(decodeURIComponent(em[1]),(await req.json<any>()).capacity);
  }
  if(p==='/admin/inventory'){
   if(env.TEST_HOOKS!=='1')return new Response('Not found',{status:404});if(!admin)return new Response('Unauthorized',{status:401});
   const event=u.searchParams.get('event')??'omega-water-hall';return Response.json(await inventory(env,event).snapshot());
  }
  if(p==='/admin/republish'){
   if(env.TEST_HOOKS!=='1')return new Response('Not found',{status:404});if(!admin)return new Response('Unauthorized',{status:401});
   const b=await req.json<any>();return Response.json({rev_id:(await publishAvailability(env,b.cycle??'availability')).revision});
  }
  if(['/availability','/availability.md','/availability.json','/.well-known/parity','/plan','/plan.md','/plan.json'].includes(p))return serveAvailability(env,req);
  const create=async(b:any,proof=false)=>{
   const id=b.hold_id??b.cycle_id,event=b.event_id??(proof?'proof-event':null),seats=b.seats??(proof?1:null),ttl=b.ttl_ms??300000;
   if(!validId(id)||!validId(event))return invalidId();
   if(!proof&&!(Array.isArray(b.ack_noncancellable)&&b.ack_noncancellable.includes('issue')))return Response.json({notice:'stop will not cancel: issue; void_tickets requires explicit choice'},{status:428});
   if(!Number.isSafeInteger(seats)||seats<1||!Number.isSafeInteger(ttl)||ttl<100||ttl>86400000)return Response.json({error:'invalid seats or TTL'},{status:400});
   if(proof&&!await env.DB.prepare('SELECT id FROM events WHERE id=?').bind(event).first())await init(event,1000);
   if(!await env.DB.prepare('SELECT id FROM events WHERE id=?').bind(event).first())return Response.json({error:'unknown event'},{status:404});
   const r=await planner.create(id);
   if('block'in r)return Response.json({...r,blocked_until:r.block?.blocked_until},{status:409});
   if('duplicate'in r)return Response.json({error:'duplicate'},{status:409});
   await env.DB.prepare('INSERT INTO domain_runs VALUES(?,?,?,NULL)').bind(id,event,JSON.stringify({event_id:event,seats,ttl_ms:ttl})).run();
   const reserved=await inventory(env,event).reserve(id,seats,ttl);
   if('error'in reserved){await env.DB.batch([env.DB.prepare('DELETE FROM seams_runs WHERE id=?').bind(id),env.DB.prepare('DELETE FROM domain_runs WHERE id=?').bind(id)]);return Response.json(reserved,{status:409});}
   const wf=await env.LANE.create({id,params:{cycle_id:id,outside_key:r.outsideKey!,...(env.TEST_HOOKS==='1'?{faults:b.faults}:{})}});
   if(!await planner.allowed(id)){await wf.terminate();await inventory(env,event).cancelResources(id);return Response.json({error:'fenced'},{status:409});}
   await publishAvailability(env);return Response.json({hold_id:id,cycle_id:id,outsideKey:r.outsideKey,...reserved});
  };
  if(p==='/holds'&&req.method==='POST')return create(await req.json<any>());
  const m=p.match(/^\/holds\/([^/]+)(?:\/(confirm|pay|release|receipt|unblock|revert))?$/);
  if(m){
   const id=decodeURIComponent(m[1]),action=m[2];if(!validId(id))return invalidId();
   const row=await env.DB.prepare('SELECT event_id FROM domain_runs WHERE id=?').bind(id).first<{event_id:string}>();
   if(action&&!['receipt','ws'].includes(action)&&req.method!=='POST')return new Response('Method not allowed',{status:405});
   if(!action){let status='unknown';try{status=(await(await env.LANE.get(id)).status()).status;}catch{}return Response.json({hold_id:id,status,...(row?await inventory(env,row.event_id).getHold(id):{})});}
   if(action==='revert'){
    if(req.method!=='POST')return new Response('Method not allowed',{status:405});
    if((env.TEST_HOOKS!=='1'&&!env.STOP_TOKEN)||(env.STOP_TOKEN&&req.headers.get('authorization')!==`Bearer ${env.STOP_TOKEN}`))return new Response('Unauthorized',{status:401});
    if((await req.json<any>()).option!=='void_tickets')return Response.json({error:'unsupported option'},{status:400});
    if(!row)return new Response('Not found',{status:404});return Response.json(await inventory(env,row.event_id).revert(id));
   }
   if(action==='confirm'){u.pathname='/planner/answer';req=new Request(u,{method:'POST',headers:req.headers,body:JSON.stringify({task:id+':supply'})});}
   else {u.pathname=`/cycles/${encodeURIComponent(id)}/${({pay:'publish',release:'stop'} as Record<string,string>)[action]??action}`;req=new Request(u,req);}
  }
  if(p==='/admin/reset'){
   const response=await proofAlias(req,env,async()=>new Response('Not found',{status:404}),ctx);
   if(response.status===200){
    for(const event of (await env.DB.prepare('SELECT id FROM events').all<{id:string}>()).results)await inventory(env,event.id).resetEvent();
    await env.DB.prepare('DELETE FROM events').run();
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS tickets(id TEXT PRIMARY KEY,hold_id TEXT,event_id TEXT,seats TEXT,voided INTEGER DEFAULT 0)').run();
    await env.DB.prepare('DELETE FROM tickets').run();
   }return response;
  }
  return proofAlias(req,env,async b=>env.TEST_HOOKS==='1'?create(b,true):new Response('Not found',{status:404}),ctx);
 }catch(error){return Response.json({error:String(error)},{status:500});}
}};
