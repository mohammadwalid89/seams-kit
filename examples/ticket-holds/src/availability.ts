import { publish,serve,schema as paritySchema } from '@seams/parity';
import { publishAtomic } from '../../_shared/publication';
import type { Env } from '../../_shared/types';
import type { EventInventory } from './event-inventory';
export const inventory=(env:Env,event:string)=>(env.RESOURCE as unknown as DurableObjectNamespace<EventInventory>).get(env.RESOURCE.idFromName(event));
export async function domainSchema(env:Env){await env.DB.prepare('CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,capacity INTEGER)').run();await env.DB.prepare(paritySchema).run();await env.DB.prepare('CREATE TABLE IF NOT EXISTS release_audit(id TEXT PRIMARY KEY,release TEXT,before_document TEXT,after_document TEXT,receipt TEXT)').run();}
export async function publishAvailability(env:Env,cycle='availability',ifAbsent=false){
 await domainSchema(env);
 const events=(await env.DB.prepare('SELECT id FROM events ORDER BY id').all<{id:string}>()).results;
 const snapshots=await Promise.all(events.map(e=>inventory(env,e.id).snapshot()));
 const claims=events.flatMap((e,i)=>(['capacity','available','held','sold'] as const).map(key=>({key:e.id+'/'+key,value:snapshots[i][key],unit:'seats',label:e.id+' '+key+(key==='available'&&snapshots[i].last_release?' — seats '+(JSON.parse(String(snapshots[i].last_release.seat_ids)) as number[]).join(',')+' released back at '+snapshots[i].last_release.released_at:'')})));
 return publishAtomic(env,claims,cycle,ifAbsent);
}
export async function serveAvailability(env:Env,req:Request){
 await domainSchema(env);
 if(!await env.DB.prepare('SELECT revision FROM seams_publication WHERE id=1').first())await publishAvailability(env,'availability',true);
 const r=await serve(env,req);
 if(new URL(req.url).pathname==='/.well-known/parity'){const b=await r.json<any>();return Response.json({...b,views:['/availability','/availability.md','/availability.json']},{headers:r.headers});}
 return r;
}
