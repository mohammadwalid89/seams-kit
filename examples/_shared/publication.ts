// copied from templates/stoppable-agent/src/index.ts at 42fdf3b
import { renderHTML,renderMD,renderJSON,schema,type Claim,type Revision } from '@seams/parity';
import { gate } from './gates';
import type { Env } from './types';
export async function publishAtomic(env:Env,claims:Claim[],cycle:string,ifAbsent=false){
 if(new Set(claims.map(c=>c.key)).size!==claims.length||claims.some(c=>!Number.isFinite(c.value)))throw Error('invalid claims');
 await env.DB.prepare(schema).run();
 const r:Revision={revision:crypto.randomUUID(),published_at:new Date().toISOString(),claims};
 const prior=await env.DB.prepare('SELECT revision FROM seams_publication WHERE id=1').first<{revision:string}>();
 const owner=await env.DB.prepare('SELECT id FROM seams_runs WHERE id=?').bind(cycle).first();
 await gate(env,cycle,'before_commit');
 const admitted='NOT EXISTS(SELECT 1 FROM seams_intents WHERE id=?)';
 const statements=[env.DB.prepare(`INSERT OR ${ifAbsent?'IGNORE':'REPLACE'} INTO seams_publication SELECT 1,?,?,?,?,? WHERE ${admitted}`).bind(r.revision,renderJSON(r),renderHTML(r),renderMD(r),renderJSON(r),owner?cycle:'')];
 if(owner)statements.push(env.DB.prepare(`INSERT INTO seams_effects(id,run_id,started,completed,revision) SELECT ?,?,?,?,? WHERE ${admitted}`).bind(cycle+':publication:'+r.revision,cycle,Date.now(),Date.now(),prior?'republish:'+prior.revision:null,cycle));
 const result=await env.DB.batch(statements);
 if(!result[0].meta.changes)return {aborted:true,revision:null};
 await gate(env,cycle,'after_commit');
 return r;
}
