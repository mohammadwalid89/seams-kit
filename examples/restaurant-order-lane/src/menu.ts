import { publish, serve, schema as paritySchema, type Claim } from '@seams/parity';
import { publishAtomic } from '../../_shared/publication';
import type { Env } from '../../_shared/types';
export const initialMenu=[{sku:'water',price:200,available:true},{sku:'meal',price:900,available:true}];
export async function publishMenu(env:Env,items:any[],cycle='menu',ifAbsent=false) {
 if(!Array.isArray(items)||!items.length||items.some(i=>typeof i.sku!=='string'||!/^[a-z0-9_-]+$/.test(i.sku)||!Number.isSafeInteger(i.price)||i.price<0||typeof i.available!=='boolean')||new Set(items.map(i=>i.sku)).size!==items.length)throw Error('invalid menu');
 const claims:Claim[]=items.flatMap(i=>[{key:i.sku+'/price',value:i.price,unit:'cents',label:i.sku},{key:i.sku+'/available',value:Number(i.available),unit:'boolean',label:i.sku}]);
 return publishAtomic(env,claims,cycle,ifAbsent);
}
export async function currentMenu(env:Env){
 await env.DB.prepare(paritySchema).run();
 let row=await env.DB.prepare('SELECT revision,json FROM seams_publication WHERE id=1').first<{revision:string,json:string}>();
 if(!row){await publishMenu(env,initialMenu,'menu',true);row=await env.DB.prepare('SELECT revision,json FROM seams_publication WHERE id=1').first<{revision:string,json:string}>();}
 return {revision:row!.revision,claims:JSON.parse(row!.json).claims as Claim[]};
}
export async function serveMenu(env:Env,req:Request){
 await currentMenu(env);
 const u=new URL(req.url);
 if(u.pathname==='/.well-known/parity'){
  const r=await serve(env,req),b=await r.json<any>();return Response.json({...b,views:['/menu','/menu.md','/menu.json']},{headers:r.headers});
 }
 return serve(env,req);
}
