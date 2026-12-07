import {read} from '@seams/readers';
import {reconcile, type RouteDay, type Slip} from './reconcile';
import header from '../../../../packages/readers/assets/own-v2.json';
import weights from '../../../../packages/readers/assets/own-v2.bin';
import layout from '../../../../packages/readers/assets/layout.json';

export interface PodEnv {DB:D1Database; AI?:{run(model:string,input:unknown):Promise<unknown>}}

/** The delivery proof step: images supply fields; independent records decide close or hold. */
export async function readAndReconcileRoute(env:PodEnv,id:string):Promise<'none'|'close'|'hold'> {
 const row=await env.DB.prepare('SELECT body FROM omega_routes WHERE id=?').bind(id).first<{body:string}>();
 if(!row)return 'none';
 const route=JSON.parse(row.body) as RouteDay;
 const slips:Slip[]=[],unreadable:string[]=[];
 for(const base of route.slips){
  const saved=await env.DB.prepare('SELECT body FROM omega_images WHERE id=? AND slip_no=?').bind(id,base.slip_no).first<{body:string}>();
  if(!saved){unreadable.push(base.slip_no);continue}
  const img=JSON.parse(saved.body) as {width:number;height:number;gray:number[];encoded?:string};
  const result=await read({READER_HEADER:header,READER_WEIGHTS:weights,AI:env.AI},
   {gray:{width:img.width,height:img.height,data:Uint8Array.from(img.gray)},encoded:img.encoded},layout as any);
  if(result.outcome==='hold'){unreadable.push(base.slip_no);continue}
  const f=result.fields;
  slips.push({...base,slip_no:String(f.slip_no),total_written:Number(f.total),cash:Number(f.cash),credit:Number(f.credit),
   recovery:Number(f.recovery),signature:!!f.signature,
   cheque:f.cheque_no?{no:String(f.cheque_no),amount:Number(f.cheque_amt)}:undefined,
   lines:base.lines.map(line=>({...line,delivered:Number(f[`qty:${line.sku}`]),empties:Number(f[`empties:${line.sku}`])}))});
 }
 const outcome=reconcile({...route,slips});
 for(const no of unreadable)outcome.holds.push({code:'unreadable',detail:`slip ${no}`});
 outcome.status=outcome.holds.length?'hold':'close';
 await env.DB.prepare('INSERT OR REPLACE INTO omega_outcomes(id,body) VALUES(?,?)').bind(id,JSON.stringify(outcome)).run();
 return outcome.status;
}
