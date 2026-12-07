// Run against one local Wrangler Worker and the documented independent job stack.
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import {execFileSync} from 'node:child_process';
const mode=process.argv[2];
assert.ok(['default','test'].includes(mode),'choose default or test');
const base=process.env.TARGET_URL ?? 'http://127.0.0.1:8787';
const ledger=process.env.JOB_URL ?? 'http://127.0.0.1:8790';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const json=async route=>(await fetch(base+route)).json();
const post=(route,body={})=>fetch(base+route,{method:'POST',body:JSON.stringify(body)});
async function wait(fn, label) {for(let i=0;i<100;i++){if(await fn())return;await pause(100);}throw Error('timeout: '+label);}
async function socket(id) {
 const ws=new WebSocket(base.replace(/^http/,'ws')+`/planner/ws?task=${id}:supply&mode=hib`);
 await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
 return ws;
}
function d1(sql) {
 const args=['d1','execute','seams-publications-test','--local','--env','test'];
 if(process.env.LOCAL_STATE)args.push('--persist-to',process.env.LOCAL_STATE);
 args.push('--command',sql);
 execFileSync('../../node_modules/.bin/wrangler',args,{cwd:new URL('../templates/stoppable-agent/',import.meta.url),stdio:'pipe'});
}
const jobs=async id=>(await fetch(ledger+`/jobs-all?cycle=${encodeURIComponent(id)}`)).json();
async function unknownReuse(expired) {
 const id='unknown-reuse-'+(expired?'expired-':'unblock-')+Date.now();
 const stopped=await post(`/cycles/${id}/stop`);assert.equal(stopped.status,200);
 const firstReceipt=await stopped.json();assert.equal(firstReceipt.verdict,'no_run_yet');assert.equal(firstReceipt.outsideKey,id);assert.deepEqual(await jobs(id),[]);
 if(expired)d1(`UPDATE seams_blocks SET until=1 WHERE id='${id}'; UPDATE seams_intents SET block_until=1 WHERE id='${id}'`);
 else assert.equal((await post(`/cycles/${id}/unblock`)).status,200);
 assert.equal((await post('/cycles',{cycle_id:id})).status,200);
 await wait(async()=>(await json(`/cycles/${id}/state`)).tasks.some(t=>t.step==='supply'),'reused supply');
 assert.equal((await post('/planner/answer',{task:id+':supply'})).status,200);
 const key=id+'~1';
 await wait(async()=>(await jobs(key)).some(j=>j.state==='running'),'reused outside job running');
 assert.equal((await jobs(key)).length,1);assert.deepEqual(await jobs(id),[]);
 const stoppedReuse=await post(`/cycles/${id}/stop`);assert.equal(stoppedReuse.status,200);
 assert.equal((await stoppedReuse.json()).outsideKey,key);assert.equal((await jobs(key))[0].state,'cancelled');
 const stale=await fetch(ledger+'/jobs',{method:'POST',body:JSON.stringify({cycle_id:id,op_id:id+':stale'})});assert.equal(stale.status,409);
 console.log('PASS unknown reuse: '+(expired?'simulated block expiry':'unblock')+' -> create -> supply -> outside accepted/running');
}
async function orphanOutside() {
 const id='unknown-outside-orphan-'+Date.now();
 const planted=await fetch(ledger+'/jobs',{method:'POST',headers:{'x-control':'plant'},body:JSON.stringify({cycle_id:id,op_id:id+':orphan',duration_ms:120000})});
 assert.equal(planted.status,200);assert.equal((await jobs(id))[0].state,'running');
 const response=await post(`/cycles/${id}/stop`),receipt=await response.json();
 assert.equal(response.status,200);assert.equal(receipt.verdict,'no_run_yet');assert.equal(receipt.components.outside.ok,true);
 assert.ok((await jobs(id)).every(j=>j.state==='cancelled'));
 assert.equal(receipt.outsideKey,id);
 assert.equal((await post(`/cycles/${id}/unblock`)).status,200);
 assert.equal((await post('/cycles',{cycle_id:id})).status,200);
 await wait(async()=>(await json(`/cycles/${id}/state`)).tasks.some(t=>t.step==='supply'),'orphan reuse supply');
 assert.equal((await post('/planner/answer',{task:id+':supply'})).status,200);
 await wait(async()=>(await jobs(id+'~1')).some(j=>j.state==='running'),'orphan reuse outside job');
 assert.equal((await jobs(id+'~1')).length,1);
 const stopped=await post(`/cycles/${id}/stop`);assert.equal(stopped.status,200);assert.equal((await stopped.json()).outsideKey,id+'~1');
 console.log('PASS unknown orphan: gen-0 job cancelled; reuse runs exactly one job on gen-1 and stop cancels it');
}
async function coordinatedReset() {
 const id='reset-orphan-'+Date.now();
 assert.equal((await fetch(ledger+'/jobs',{method:'POST',body:JSON.stringify({cycle_id:id,op_id:id+':orphan'})})).status,200);
 assert.equal((await post(`/cycles/${id}/stop`)).status,200);
 // Exercise nonzero generations as well as fence markers before clearing both stores.
 const rotated='reset-generation-'+Date.now();
 await post(`/cycles/${rotated}/stop`);await post(`/cycles/${rotated}/unblock`);
 assert.equal((await post('/cycles',{cycle_id:rotated})).status,200);
 assert.equal((await post('/admin/reset')).status,200);
 assert.equal((await fetch(ledger+'/reset',{method:'POST'})).status,200);
 d1(`SELECT CASE WHEN COUNT(*)=0 THEN 1 ELSE json('invalid') END FROM seams_outside_generations; SELECT CASE WHEN COUNT(*)=0 THEN 1 ELSE json('invalid') END FROM seams_outside_fences`);
 for(const cycle of [id]) {
  assert.equal((await post('/cycles',{cycle_id:cycle})).status,200);
  await wait(async()=>(await json(`/cycles/${cycle}/state`)).tasks.some(t=>t.step==='supply'),'reset supply');
  assert.equal((await post('/planner/answer',{task:cycle+':supply'})).status,200);
  await wait(async()=>(await jobs(cycle)).some(j=>j.state==='running'),'reset gen-0 job');
  assert.deepEqual(await jobs(cycle+'~1'),[]);
  const stopped=await post(`/cycles/${cycle}/stop`);assert.equal(stopped.status,200);assert.equal((await stopped.json()).outsideKey,cycle);
 }
 console.log('PASS coordinated reset: fence and generation tables cleared; orphan ID runs again on gen-0');
}
async function denied(id) {
 await new Promise((resolve,reject)=>{
  const ws=new WebSocket(base.replace(/^http/,'ws')+`/planner/ws?task=${id}:supply&mode=hib`);
  ws.on('unexpected-response',(_req,res)=>{res.resume();_req.destroy();try{assert.equal(res.statusCode,409);resolve();}catch(e){reject(e);}});
  ws.on('open',()=>{ws.close();reject(Error('fenced socket admitted'));});
  ws.on('error',reject);
 });
}
async function stopClosed(id,ws,requirePending=false) {
 let confirmed=false,pending=false;
 for(let i=0;i<40;i++) {
  const r=await post(`/cycles/${id}/stop`), receipt=await r.json();
  const inventory=await json('/planner/inventory');
  const sockets=inventory.sockets.filter(s=>s.task.startsWith(id+':'));
  if(r.status===200){assert.ok(sockets.every(s=>s.readyState===3),'200 requires server sockets CLOSED');assert.notEqual(ws.readyState,WebSocket.OPEN,'peer received close');ws.terminate();confirmed=true;break;}
  assert.equal(r.status,202);pending=true;assert.equal(receipt.verdict,'stopping');await pause(100);
 }
 assert.ok(confirmed,'eventual confirmed closure');if(requirePending)assert.ok(pending,'unknown stop must report 202 while socket is CLOSING');await denied(id);
}
// Named G8 regressions use direct local D1 and the independent ledger as witnesses.
function fastD1(sql,params=[]) {
 const state=process.env.LOCAL_STATE;
 assert.ok(state,'G8 requires LOCAL_STATE pointing at the running starter');
 const script=`import sqlite3,glob,json,sys\nf=[p for p in glob.glob(sys.argv[1]+'/v3/d1/**/*.sqlite',recursive=True) if not p.endswith('/metadata.sqlite')]\nassert len(f)==1,f\nc=sqlite3.connect(f[0],timeout=10);c.row_factory=sqlite3.Row\nr=c.execute(sys.argv[2],json.loads(sys.argv[3]));o=[dict(x) for x in r.fetchall()];c.commit();print(json.dumps(o))`;
 return JSON.parse(execFileSync('python3',['-c',script,state,sql,JSON.stringify(params)],{encoding:'utf8'}));
}
const proxy=process.env.PROXY_URL??'http://127.0.0.1:8791';
const proxyFault=b=>fetch(proxy+'/_faults',{method:'POST',body:JSON.stringify(b)});
const proxyReset=()=>fetch(proxy+'/_reset',{method:'POST'});
async function g8Inflight(){
 const id='g8-inflight-'+Date.now();await proxyFault({match:'/jobs?g8=held',hang_ms:2000});
 try{
  const before=await(await fetch(proxy+'/_stats')).json();
  const submission=fetch(proxy+'/jobs?g8=held',{method:'POST',body:JSON.stringify({cycle_id:id,op_id:id+':held',duration_ms:60000})});
  await wait(async()=>(await(await fetch(proxy+'/_stats')).json()).delayed>before.delayed,'held submission');
  const stopped=await post(`/cycles/${id}/stop`);assert.equal(stopped.status,200);assert.equal((await stopped.json()).verdict,'no_run_yet');
  const result=await submission;assert.equal(result.status,409);assert.equal((await result.json()).error,'cycle fenced');assert.deepEqual(await jobs(id),[]);
  assert.ok(fastD1('SELECT block_until FROM seams_intents WHERE id=?',[id])[0].block_until>Date.now());
  console.log('PASS G8 in-flight submission vs unknown stop');
 }finally{await proxyReset();}
}
async function g8Generation(){
 const id='g8-generation-'+Date.now();await proxyFault({match:'/cancel',hang_ms:2000});
 try{
  const delayedAt=Date.now(),oldStop=post(`/cycles/${id}/stop`);
  await wait(async()=>fastD1('SELECT id FROM seams_intents WHERE id=?',[id]).length===1,'gen-0 intent');
  await post(`/cycles/${id}/unblock`);assert.equal((await post('/cycles',{cycle_id:id})).status,200);
  await proxyReset();
  await wait(async()=>(await json(`/cycles/${id}/state`)).tasks.some(t=>t.step==='supply'),'gen-1 supply');
  assert.equal((await post('/planner/answer',{task:id+':supply'})).status,200);
  await wait(async()=>(await jobs(id+'~1')).some(j=>j.state==='running'),'gen-1 running');
  await oldStop;await pause(Math.max(0,delayedAt+2300-Date.now()));
  assert.equal((await jobs(id+'~1')).length,1);assert.equal((await jobs(id+'~1'))[0].state,'running');
  assert.equal(fastD1('SELECT gen FROM seams_outside_generations WHERE id=?',[id])[0].gen,1);
  assert.deepEqual(fastD1('SELECT body FROM seams_receipts WHERE id=?',[id]),[],'old receipt cannot overwrite generation 1');
  assert.equal((await post(`/cycles/${id}/stop`)).status,200);
  console.log('PASS G8 delayed gen-0 stop vs gen-1');
 }finally{await proxyReset();}
}
async function g8LostAck(){
 const id='g8-lost-ack-'+Date.now();assert.equal((await post('/cycles',{cycle_id:id})).status,200);
 await wait(async()=>(await json(`/cycles/${id}/state`)).tasks.some(t=>t.step==='supply'),'supply');
 await post('/planner/answer',{task:id+':supply'});await wait(async()=>(await jobs(id)).length===1,'outside running');
 await proxyFault({match:'/cancel',drop_pct:100,drop_after:'response'});
 try{
  const stopped=await post(`/cycles/${id}/stop`);assert.equal(stopped.status,202);const r=await stopped.json();assert.equal(r.verdict,'stopping');assert.ok(r.unresolved.includes('outside'));
  assert.ok((await jobs(id)).every(j=>j.state==='cancelled'));
  assert.equal(JSON.parse(fastD1('SELECT body FROM seams_receipts WHERE id=?',[id])[0].body).verdict,'stopping');
 }finally{await proxyReset();}
 await wait(async()=>JSON.parse(fastD1('SELECT body FROM seams_receipts WHERE id=?',[id])[0].body).verdict==='stopped','lost ack recovery');
 console.log('PASS G8 lost cancel ack -> 202');
}
async function g8ReceiptSave(){
 const id='g8-save-failure-'+Date.now();assert.equal((await post('/cycles',{cycle_id:id})).status,200);
 await wait(async()=>(await json(`/cycles/${id}/state`)).tasks.length,'supply');
 fastD1("CREATE TRIGGER g8_fail_receipt BEFORE INSERT ON seams_receipts BEGIN SELECT RAISE(ABORT,'synthetic receipt save failure'); END");
 try{
  assert.equal((await post(`/cycles/${id}/stop`)).status,500);
  assert.deepEqual(fastD1('SELECT body FROM seams_receipts WHERE id=?',[id]),[]);
  assert.equal(fastD1('SELECT finished FROM seams_intents WHERE id=?',[id])[0].finished,0);
 }finally{fastD1('DROP TRIGGER g8_fail_receipt');}
 await wait(async()=>{const r=fastD1('SELECT body FROM seams_receipts WHERE id=?',[id])[0];return r&&JSON.parse(r.body).verdict==='stopped';},'receipt save recovery');
 assert.equal(fastD1('SELECT finished FROM seams_intents WHERE id=?',[id])[0].finished,1);
 assert.ok((await jobs(id)).every(j=>j.state!=='running'));
 console.log('PASS G8 D1 receipt-save failure -> 500 then recovery');
}

if(mode==='default') {
 assert.equal((await post('/admin/reset')).status,404);
 const id='default-faults-'+Date.now();
 const faults={f1:true,f2:true,f3:true,test_sleep_ms:60000,alarm_fault:'throw',ctor_throw_ms:60000,clear_ws:true,evict:true,stall:{match:'/',ms:60000,then:'fail'}};
 assert.equal((await post('/cycles',{cycle_id:id,faults,...faults,planner:faults,TEST_HOOKS:'1'})).status,200);
 await wait(async()=>(await json(`/cycles/${id}/state`)).tasks.some(t=>t.step==='supply'),'supply');
 await pause(500);assert.equal((await json('/planner/inventory')).alarm_scheduled,false,'f2 ignored');
 for(const alarm_fault of ['throw','abort'])assert.equal((await post('/admin/hook',{planner:{...faults,alarm_fault},stall:faults.stall})).status,404);
 const ws=await socket(id);
 assert.equal((await post('/planner/answer',{task:id+':supply'})).status,200);
 await wait(async()=>(await json(`/cycles/${id}/state`)).tasks.some(t=>t.step==='reconcile'&&t.status==='done'),'sleep and retry faults ignored');
 const jobs=await (await fetch(ledger+`/jobs-all?cycle=${id}`)).json();assert.equal(jobs.length,1,'f3 ignored');
 await stopClosed(id,ws);
 await denied('never-created-'+Date.now());
 console.log('PASS default: all payload fault fields ignored; admin hooks hidden; normal workflow, single job, socket and stop work');
} else {
 await post('/admin/reset');
 await unknownReuse(false);
 await unknownReuse(true);
 await orphanOutside();
 await coordinatedReset();
 await g8Inflight();
 await g8Generation();
 await g8LostAck();
 await g8ReceiptSave();
 const id='legacy-orphan-'+Date.now();
 assert.equal((await post('/cycles',{cycle_id:id})).status,200);
 await wait(async()=>(await json(`/cycles/${id}/state`)).tasks.length,'supply');
 const ws=await socket(id);
 // Simulate pre-upgrade resources whose run registration is missing, without weakening admission.
 d1(`DELETE FROM seams_runs WHERE id='${id}'`);
 assert.equal(ws.readyState,WebSocket.OPEN);
 await stopClosed(id,ws,true);
 assert.equal((await post('/cycles',{cycle_id:id})).status,409);
 const confirmedReceipt=await json(`/cycles/${id}/receipt`);
 await post('/admin/hook',{stall:{match:'/inventory32',ms:1,then:'fail'}});
 assert.equal((await post(`/cycles/${id}/stop`)).status,202);
 assert.deepEqual(await json(`/cycles/${id}/receipt`),confirmedReceipt,'late failure cannot overwrite confirmed receipt');
 await post('/admin/hook',{stall:null});
 for(let n=0;n<5;n++) {
  const race='admission-race-'+Date.now()+'-'+n;
  assert.equal((await post('/cycles',{cycle_id:race})).status,200);
  const opening=socket(race).catch(()=>null);
  const stopped=post(`/cycles/${race}/stop`);
  const [opened]=await Promise.all([opening,stopped]);
  if(opened)await stopClosed(race,opened);else await denied(race);
 }
 console.log('PASS test: legacy unknown-ID socket returns 202 while CLOSING, then CLOSED before 200; post-block socket/create rejected; monotonic receipt survives late failure; five admission/stop races');
}
