import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,webcrypto} from 'node:crypto';
import {stop,reconcile,signingHeaders,outsideService,outsideKey} from '../packages/stop/dist/index.js';
globalThis.crypto??=webcrypto;
function fixture(){let status='running',saved,schedules=0;const intent={runId:'x',started:1,alreadyFinished:false};const env={store:{begin:async()=>intent,save:async r=>{saved=r;}},workflow:{status:async()=>status,terminate:async()=>{status='terminated';}},resources:{cancel:async()=>({ok:true}),inventory:async()=>({alarm_scheduled:false,sockets:[],rpc_sessions:0})},outside:{cancel:async()=>({ok:true,fenced:true,running:[]}),jobs:async()=>[]},recovery:{schedule:async()=>{schedules++;}}};return {env,intent,get saved(){return saved;},get schedules(){return schedules;}};}
test('confirmed cleanup produces stopped and schedules recovery before cleanup',async()=>{const f=fixture();f.env.resources.cancel=async()=>{assert.equal(f.schedules,1);return {ok:true};};assert.equal((await stop(f.env,'x')).verdict,'stopped');assert.equal(f.saved.state,'stopped');});
test('every unconfirmed part prevents stopped, even with quiet inventory',async()=>{for(const part of ['workflow','timers','outside','effects']){const f=fixture();if(part==='workflow')f.env.workflow.terminate=async()=>{throw Error('lost ack');};if(part==='timers')f.env.resources.cancel=async()=>({ok:false});if(part==='outside')f.env.outside.cancel=async()=>({ok:true,fenced:false,running:[]});if(part==='effects')f.env.effects=async()=>{throw Error('unavailable');};const r=await stop(f.env,'x');assert.equal(r.verdict,'stopping');assert.ok(r.unresolved.includes(part));}});
test('runtime CLOSING sockets are unresolved until CLOSED',async()=>{const f=fixture();f.env.resources.inventory=async()=>({alarm_scheduled:false,sockets:[{readyState:2}],rpc_sessions:0});assert.equal((await stop(f.env,'x')).verdict,'stopping');f.env.resources.inventory=async()=>({alarm_scheduled:false,sockets:[{readyState:3}],rpc_sessions:0});assert.equal((await reconcile(f.env,f.intent)).verdict,'stopped');});
test('already_finished requires all cleanup confirmations',async()=>{const f=fixture();f.intent.alreadyFinished=true;assert.equal((await stop(f.env,'x')).verdict,'already_finished');f.env.outside.jobs=async()=>[{state:'running'}];assert.equal((await stop(f.env,'x')).verdict,'stopping');});
test('unknown run gets 24h durable block and no phantom cleanup',async()=>{const f=fixture();f.env.store.begin=async(id,now,until)=>{assert.equal(until-now,86400000);return {...f.intent,block:{blocked_until:until}};};f.env.workflow.status=async()=>{throw Error('must not create instance');};const r=await stop(f.env,'x');assert.equal(r.verdict,'no_run_yet');assert.ok(r.block.blocked_until>Date.now());});
test('timeout records stopping; later reconcile can confirm',async()=>{const f=fixture();f.env.resources.cancel=()=>new Promise(()=>{});assert.equal((await stop(f.env,'x',{timeoutMs:5})).verdict,'stopping');f.env.resources.cancel=async()=>({ok:true});assert.equal((await reconcile(f.env,f.intent)).verdict,'stopped');});
test('completed effects and revert choices survive receipt',async()=>{const f=fixture();const effects={completed_during_stop:[{id:'job',description:'completed'}],revert_options:[{id:'revision',description:'restore',automatic:false}]};f.env.effects=async()=>effects;assert.deepEqual((await stop(f.env,'x')).completed_during_stop,effects.completed_during_stop);assert.deepEqual(f.saved.revert_options,effects.revert_options);});
test('HMAC signs exact bytes, encoded pathname, timestamp and nonce',async()=>{const path='/cycles/a%2Fb/cancel',body='{"cycle":"a/b"}';const h=await signingHeaders('test-key',path,body,'123','nonce');assert.equal(h['x-sig'],createHmac('sha256','test-key').update(`POST\n${path}\n123\nnonce\n${body}`).digest('hex'));assert.notEqual(h['x-sig'],(await signingHeaders('test-key',path,body+' ','123','nonce'))['x-sig']);});
test('outside transport sends signed cancel and rejects failed inventory',async()=>{const service=outsideService('http://local','key',async(url,init)=>{assert.equal(new URL(url).pathname,'/cycles/a%2Fb/cancel');assert.ok(init.headers['x-sig']);return Response.json({ok:true,fenced:true,running:[]});});assert.equal((await service.cancel('a/b',AbortSignal.timeout(100))).fenced,true);await assert.rejects(outsideService('http://local','key',async()=>new Response('',{status:503})).jobs('x',AbortSignal.timeout(100)));});
test('unknown outside job state never confirms cleanup',async()=>{const f=fixture();f.env.outside.jobs=async()=>[{job_id:'j',state:'unknown'}];assert.equal((await stop(f.env,'x')).verdict,'stopping');});
test('storage or recovery failures reject before any cleanup claim',async()=>{for(const point of ['begin','schedule','save']){const f=fixture();if(point==='schedule')f.env.recovery.schedule=async()=>{throw Error('unavailable');};else f.env.store[point]=async()=>{throw Error('unavailable');};await assert.rejects(stop(f.env,'x'),/unavailable/);}});
test('unknown-ID stop contacts resource and outside adapters; open legacy sockets cannot confirm',async()=>{
 const f=fixture();f.intent.block={blocked_until:Date.now()+86400000};let cancel=0,jobs=0;
 f.env.resources.cancel=async()=>{cancel++;return {ok:true};};
 f.env.resources.inventory=async()=>({alarm_scheduled:false,sockets:[{readyState:1}],rpc_sessions:0});
 f.env.outside.cancel=async()=>{jobs++;return {ok:true,fenced:true,running:[]};};
 assert.equal((await stop(f.env,'x')).verdict,'stopping');assert.equal(cancel,1);assert.equal(jobs,1);
 f.env.resources.inventory=async()=>({alarm_scheduled:false,sockets:[{readyState:3}],rpc_sessions:0});
 assert.equal((await reconcile(f.env,f.intent)).verdict,'no_run_yet');
 f.env.outside.jobs=async()=>{throw Error('ledger unavailable');};
 assert.equal((await reconcile(f.env,f.intent)).verdict,'stopping');
});

test('every stop fences before inventory, including empty or terminal unknown inventory',async()=>{
 for(const inventory of [[],[{state:'done'},{state:'cancelled'}]]) {
  const f=fixture();f.intent.block={blocked_until:Date.now()+86400000};const calls=[];
  f.env.outside.jobs=async()=>{calls.push('jobs');return inventory;};
  f.env.outside.cancel=async()=>{calls.push('cancel');return {ok:true,fenced:true,running:[]};};
  assert.equal((await stop(f.env,'x')).verdict,'no_run_yet');
  assert.deepEqual(calls,['cancel','jobs']);
  f.env.outside.cancel=async()=>{throw Error('cancel unavailable');};
  assert.equal((await stop(f.env,'x')).verdict,'stopping');
 }
});
test('outside keys preserve generation zero and distinguish successive generations',()=>{
 assert.equal(outsideKey('cycle'),'cycle');assert.equal(outsideKey('cycle',0),'cycle');
 assert.equal(outsideKey('cycle',1),'cycle~1');assert.equal(outsideKey('cycle',27),'cycle~27');
 for(const invalid of [-1,0.5,NaN,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>outsideKey('cycle',invalid));
});
test('reconciliation captures the run outside key in cancel, inventory, effects and receipt',async()=>{
 const f=fixture(),calls=[];f.intent.outsideKey='x~2';
 f.env.outside.cancel=async(key)=>{calls.push(['cancel',key]);return {ok:true,fenced:true,running:[]};};
 f.env.outside.jobs=async(key)=>{calls.push(['jobs',key]);return [];};
 f.env.effects=async(id,since,key)=>{calls.push(['effects',id,since,key]);return {completed_during_stop:[],revert_options:[]};};
 const r=await stop(f.env,'x');assert.equal(r.outsideKey,'x~2');assert.equal(f.saved.outsideKey,'x~2');
 assert.deepEqual(calls,[['cancel','x~2'],['jobs','x~2'],['effects','x',1,'x~2']]);
});
test('one stop emits exactly one analytics point and one OTel line',async()=>{
 const f=fixture(),points=[],lines=[];
 f.env.TELEMETRY={writeDataPoint:p=>points.push(p)};
 f.env.OTEL_EXPORT=line=>lines.push(line);
 assert.equal((await stop(f.env,'x')).verdict,'stopped');
 assert.equal(points.length,1);assert.equal(lines.length,1);
 assert.equal(JSON.parse(lines[0]).name,'seams.stop');
});
