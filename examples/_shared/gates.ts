// copied from templates/stoppable-agent/src/index.ts at 42fdf3b
import type { Env } from './types';
const points=new Set(['before_commit','after_commit','notify','issue']);
export async function gateRoute(req:Request,env:Env){
 if(env.TEST_HOOKS!=='1')return new Response('Not found',{status:404});
 const u=new URL(req.url), b=req.method==='POST'?await req.json<any>():Object.fromEntries(u.searchParams);
 if(!points.has(b.point)||typeof b.cycle!=='string')return Response.json({error:'unsupported gate'},{status:422});
 if(req.method==='POST'){
  if(!['hold','release'].includes(b.state))return Response.json({error:'invalid state'},{status:400});
  await env.DB.prepare('INSERT INTO example_gates VALUES(?,?,?) ON CONFLICT(cycle,point) DO UPDATE SET state=excluded.state').bind(b.cycle,b.point,b.state).run();
 }
 return Response.json(await env.DB.prepare('SELECT state FROM example_gates WHERE cycle=? AND point=?').bind(b.cycle,b.point).first()??{state:'open'});
}
export async function gate(env:Env,cycle:string,point:string){
 if(env.TEST_HOOKS!=='1')return;
 const read=()=>env.DB.prepare('SELECT state FROM example_gates WHERE cycle=? AND point=?').bind(cycle,point).first<{state:string}>();
 if((await read())?.state!=='hold')return;
 await env.DB.prepare("UPDATE example_gates SET state='reached' WHERE cycle=? AND point=? AND state='hold'").bind(cycle,point).run();
 while((await read())?.state==='reached')await new Promise(r=>setTimeout(r,25));
}
