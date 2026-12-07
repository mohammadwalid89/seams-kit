// Additional bounded local gap checks, after acceptance and before any other fault controller.
import {assert,uid,ok,post,json,pause,wait,jobs,fault,resetFault,d1} from './test-lib.mjs';
const example=process.argv[2];assert.ok(['restaurant-order-lane','ticket-holds'].includes(example));
async function setup(){const id=uid('fault-case');await ok('/cycles',{cycle_id:id,faults:{f3:true}});await wait(async()=>(await json('/cycles/'+id+'/state')).tasks.some(t=>t.step==='supply'));await ok('/planner/answer',{task:id+':supply'});await wait(async()=>(await jobs(id)).length===2);return id;}
try{
 const forged=await setup();await fault({match:'/cancel',forge_cancel_ack:true});
 let r=await post('/cycles/'+forged+'/stop');assert.equal(r.status,202);assert.ok((await r.json()).unresolved.includes('outside'));assert.ok((await jobs(forged)).every(j=>j.state==='running'));
 await resetFault();await ok('/cycles/'+forged+'/stop');assert.ok((await jobs(forged)).every(j=>j.state==='cancelled'));console.log(JSON.stringify({case:'G4',pass:true}));
 const drip=await setup();await fault({match:'/cancel',slow_drip:true});
 const started=Date.now();r=await post('/cycles/'+drip+'/stop');assert.equal(r.status,202);assert.ok(Date.now()-started<=2500);assert.ok((await r.json()).unresolved.includes('outside'));assert.ok((await jobs(drip)).every(j=>j.state==='cancelled'));
 await resetFault();await wait(async()=>{const r=d1(example,'SELECT body FROM seams_receipts WHERE id=?',[drip])[0];return r&&JSON.parse(r.body).verdict==='stopped';},'drip recovery');console.log(JSON.stringify({case:'G6',pass:true}));
 const backoff=uid('backoff');await fault({match:'/cancel',drop_pct:100,drop_after:'request'});
 const before=(await json('/admin/hook?planner=0')).alarm_runs.length;
 r=await post('/cycles/'+backoff+'/stop');assert.equal(r.status,202);
 for(let n=0;n<120;n++)await pause(1000);
 const after=(await json('/admin/hook?planner=0')).alarm_runs.length;
 assert.ok(after-before<=25,'bounded finisher wakes');
 const intent=d1(example,'SELECT attempts,finished FROM seams_intents WHERE id=?',[backoff])[0];assert.ok(intent.attempts>0&&intent.attempts<=25);assert.equal(intent.finished,0);
 console.log(JSON.stringify({case:'G5',pass:true,wakes:after-before,attempts:intent.attempts,window_ms:120000}));
 await resetFault();r=await post('/cycles/'+backoff+'/stop');assert.equal(r.status,200);
}finally{await resetFault();}
