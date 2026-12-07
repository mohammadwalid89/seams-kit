import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {read} from '../../../packages/readers/dist/index.js';
const base=process.env.TARGET_URL??'http://127.0.0.1:8787';
const ledger=process.env.JOB_URL??'http://127.0.0.1:8790';
const state=process.env.LOCAL_STATE;
if(!state)throw Error('LOCAL_STATE is required for the independent D1 oracle');
const post=async(path,body={})=>{const r=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,200,path+': '+await r.clone().text());return r.json();};
const get=async(path)=>{const r=await fetch(base+path);assert.equal(r.status,200,path);return r.json();};
const wait=async(fn)=>{for(let i=0;i<150;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100));}throw Error('runtime wait timed out');};
const sql=(query,args=[])=>JSON.parse(execFileSync('python3',['-c','import sqlite3,glob,json,sys; files=[p for p in glob.glob(sys.argv[1]+"/v3/d1/**/*.sqlite",recursive=True) if not p.endswith("/metadata.sqlite")]; assert len(files)==1,files; c=sqlite3.connect(files[0]); c.row_factory=sqlite3.Row; print(json.dumps([dict(x) for x in c.execute(sys.argv[2],json.loads(sys.argv[3])).fetchall()]))',state,query,JSON.stringify(args)],{encoding:'utf8'}));
const day='2026-12-04',route=(await post('/day/generate',{day,seed:93021,routes:2,p_bad:1})).routes[0];
assert.ok(route.stops>=25);
await post('/week/publish');
const parity=await get('/.well-known/parity');assert.equal(parity.views.length,3);
await post('/cycles',{cycle_id:route.id});
await wait(async()=>(await get('/cycles/'+route.id+'/state')).tasks.some(t=>t.step==='supply'));
await post('/planner/answer',{task:route.id+':supply'});
await wait(async()=>sql('SELECT body FROM omega_outcomes WHERE id=?',[route.id]).length===1);
const outcome=JSON.parse(sql('SELECT body FROM omega_outcomes WHERE id=?',[route.id])[0].body);
assert.equal(outcome.status,'hold');assert.ok(outcome.holds.some(h=>h.code==='unreadable'));
await post('/routes/'+route.id+'/review');
await wait(async()=>sql('SELECT id FROM seams_runs WHERE id=?',[route.id]).length===1);
const jobs=async()=>{const r=await fetch(ledger+'/jobs-all?cycle='+encodeURIComponent(route.id));assert.equal(r.status,200);return r.json();};
await wait(async()=>(await jobs()).length>0);
const stop=await post('/cycles/'+route.id+'/stop');assert.equal(stop.verdict,'stopped');
await wait(async()=>(await get('/cycles/'+route.id+'/status')).status==='terminated');
assert.ok((await jobs()).every(j=>j.state==='cancelled'||j.state==='done'));
assert.equal(sql('SELECT id FROM seams_intents WHERE id=?',[route.id]).length,1);
assert.equal(sql('SELECT body FROM seams_receipts WHERE id=?',[route.id]).length,1);
// A second route uses generated bitmap slips all the way through the Worker reader and D1 close decision.
const closeSeed=1,closeDay='2026-12-05';
const generated=(await post('/day/generate',{day:closeDay,seed:closeSeed,routes:1,p_bad:0})).routes[0];
assert.ok(generated.truth.planted_ok.includes('extra_delivery'));
const modulePath=join(tmpdir(),'seams-omega-accept-'+process.pid+'.mjs');
await build({entryPoints:['templates/omega-water/src/pod/generate.ts'],outfile:modulePath,bundle:true,platform:'node',format:'esm'});
const {generateDay}=await import(pathToFileURL(modulePath));
const closeRecord=generateDay(closeSeed,closeDay,1,0)[0].record;
const header=JSON.parse(readFileSync('packages/readers/assets/own-v2.json'));
const layout=JSON.parse(readFileSync('packages/readers/assets/layout.json'));
const bytes=readFileSync('packages/readers/assets/own-v2.bin');
const readerEnv={READER_HEADER:header,READER_WEIGHTS:bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)};
let firstExact=0,firstClose=0,images=0;
for(const slip of closeRecord.slips){
 let chosen;
 for(let seed=1;seed<=50;seed++){
  const j=JSON.parse(execFileSync('python3',['templates/omega-water/test/fixtures/render-slip.py','/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',String(seed)],{input:JSON.stringify(slip),encoding:'utf8'}));
  const gray=Buffer.from(j.gray_b64,'base64');
  const result=await read(readerEnv,{gray:{width:j.width,height:j.height,data:gray}},layout);
  const fields=result.fields;
  const exact=fields.slip_no===slip.slip_no&&fields.total===slip.total_written&&fields.cash===slip.cash&&fields.credit===slip.credit&&fields.recovery===slip.recovery&&fields.cheque_no===(slip.cheque?.no??'')&&fields.cheque_amt===(slip.cheque?.amount??0)&&fields.signature===slip.signature&&
   ['refill-19l','bottle-6l','case-1_5l','case-500ml'].every(sku=>fields[`qty:${sku}`]===slip.lines.filter(l=>l.sku===sku).reduce((n,l)=>n+l.delivered,0)&&fields[`empties:${sku}`]===slip.lines.filter(l=>l.sku===sku).reduce((n,l)=>n+l.empties,0));
  if(seed===1){if(exact)firstExact++;if(exact&&result.outcome==='ok')firstClose++;}
  if(exact&&result.outcome==='ok'){chosen={width:j.width,height:j.height,gray:[...gray]};break;}
 }
 assert.ok(chosen,'no readable image variant for '+slip.slip_no);
 await post('/routes/'+generated.id+'/slips/'+slip.slip_no,chosen);images++;
}
await post('/cycles',{cycle_id:generated.id});
await wait(async()=>(await get('/cycles/'+generated.id+'/state')).tasks.some(t=>t.step==='supply'));
await post('/planner/answer',{task:generated.id+':supply'});
await wait(async()=>sql('SELECT body FROM omega_outcomes WHERE id=?',[generated.id]).length===1);
const closeOutcome=JSON.parse(sql('SELECT body FROM omega_outcomes WHERE id=?',[generated.id])[0].body);
assert.equal(closeOutcome.status,'close',JSON.stringify(closeOutcome.holds));
assert.equal(closeOutcome.holds.length,0);
const otel=(await (await fetch(base+'/telemetry.jsonl')).text()).trim().split('\n').filter(Boolean).map(JSON.parse);
assert.ok(otel.some(line=>line.name==='seams.stop'));
assert.ok(otel.some(line=>line.name==='seams.publish'));
console.log(JSON.stringify({hold_route:route.id,hold_stops:route.stops,close_route:generated.id,close_stops:closeRecord.slips.length,images,first_exact:firstExact,first_close:firstClose,close_status:closeOutcome.status,otel_records:otel.length,pass:true}));
