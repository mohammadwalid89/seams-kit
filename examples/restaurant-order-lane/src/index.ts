import { schema } from '../../_shared/d1-store';
import { validId, invalidId } from '../../_shared/ids';
import { proofAlias } from '../../_shared/proof-alias';
import { currentMenu, publishMenu, serveMenu, initialMenu } from './menu';
import type { Env } from '../../_shared/types';
export { Agent } from '../../_shared/agent';
export { Finisher } from '../../_shared/finisher';
export { OrderRoom } from './order-room';
export { OrderLane } from './order-lane';
export default { async fetch(req:Request,env:Env,ctx:ExecutionContext):Promise<Response>{
 try {
  await schema(env);
  const u=new URL(req.url),p=u.pathname,planner=env.AGENT.get(env.AGENT.idFromName('planner'));
  const admin=env.TEST_HOOKS==='1'&&(!env.ADMIN_TOKEN||req.headers.get('x-admin-token')===env.ADMIN_TOKEN);
  if(p==='/menu/publish'&&req.method==='POST'){
   if(!(env.TEST_HOOKS==='1'&&!env.ADMIN_TOKEN)&&(!env.ADMIN_TOKEN||req.headers.get('x-admin-token')!==env.ADMIN_TOKEN))return new Response('Unauthorized',{status:401});
   const b=await req.json<any>();try{return Response.json(await publishMenu(env,b.items,b.cycle??'menu'));}catch{return Response.json({error:'invalid menu'},{status:400});}
  }
  if(p==='/admin/republish'){
   if(env.TEST_HOOKS!=='1')return new Response('Not found',{status:404});
   if(!admin)return new Response('Unauthorized',{status:401});
   const b=await req.json<any>();const r=await publishMenu(env,initialMenu,b.cycle??'menu');return Response.json({rev_id:r.revision});
  }
  if(['/menu','/menu.md','/menu.json','/.well-known/parity','/plan','/plan.md','/plan.json'].includes(p))return serveMenu(env,req);
  const create=async(b:any,proof=false)=>{
   const id=b.order_id??b.cycle_id;
   if(!validId(id))return invalidId();
   if(!proof&&!(Array.isArray(b.ack_noncancellable)&&b.ack_noncancellable.includes('notify')))return Response.json({notice:'stop will not cancel: notify; notification is irreversible'},{status:428});
   const items=b.items??(proof?[{sku:'water',qty:1}]:null),menu=await currentMenu(env);
   if(!Array.isArray(items)||!items.length||items.some(i=>!Number.isSafeInteger(i.qty)||i.qty<=0||!menu.claims.some(c=>c.key===i.sku+'/available'&&c.value===1)))return Response.json({error:'invalid or unavailable item'},{status:400});
   const registered=await planner.create(id);
   if('block'in registered)return Response.json({...registered,blocked_until:registered.block?.blocked_until},{status:409});
   if('duplicate'in registered)return Response.json({error:'duplicate'},{status:409});
   const priced=items.map(i=>({...i,price:menu.claims.find(c=>c.key===i.sku+'/price')!.value}));
   await env.DB.prepare('INSERT INTO domain_runs VALUES(?,?,?,?)').bind(id,null,JSON.stringify({items:priced,menu_revision:menu.revision}),menu.revision).run();
   const wf=await env.LANE.create({id,params:{cycle_id:id,outside_key:registered.outsideKey!,...(env.TEST_HOOKS==='1'?{faults:b.faults}:{})}});
   if(!await planner.allowed(id)){await wf.terminate();return Response.json({error:'fenced'},{status:409});}
   return Response.json({order_id:id,cycle_id:id,outsideKey:registered.outsideKey,menu_revision:menu.revision});
  };
  if(p==='/orders'&&req.method==='POST')return create(await req.json<any>());
  const m=p.match(/^\/orders\/([^/]+)(?:\/(kitchen-confirm|ready|cancel|receipt|unblock|ws))?$/);
  if(m){
   const id=decodeURIComponent(m[1]),action=m[2];if(!validId(id))return invalidId();
   if(action&&!['receipt','ws'].includes(action)&&req.method!=='POST')return new Response('Method not allowed',{status:405});
   if(!action){const row=await env.DB.prepare('SELECT body FROM domain_runs WHERE id=?').bind(id).first<{body:string}>();let status='unknown';try{status=(await(await env.LANE.get(id)).status()).status;}catch{}return Response.json({order_id:id,...JSON.parse(row?.body??'{}'),status});}
   if(action==='kitchen-confirm'){u.pathname='/planner/answer';req=new Request(u,{method:'POST',headers:req.headers,body:JSON.stringify({task:id+':supply'})});}
   else if(action==='ws'){u.pathname='/planner/ws';u.searchParams.set('task',id+':supply');u.searchParams.set('mode','hib');req=new Request(u,req);}
   else {u.pathname=`/cycles/${encodeURIComponent(id)}/${({ready:'publish',cancel:'stop'} as Record<string,string>)[action]??action}`;req=new Request(u,req);}
  }
  return proofAlias(req,env,async b=>env.TEST_HOOKS==='1'?create(b,true):new Response('Not found',{status:404}),ctx);
 }catch(error){return Response.json({error:String(error)},{status:500});}
}};
