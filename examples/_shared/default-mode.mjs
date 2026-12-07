// Run against a default-mode example Worker, with its independent local ledger.
import {assert,uid,ok,post,json,wait,jobs} from './test-lib.mjs';
const name=process.argv[2];assert.ok(['restaurant-order-lane','ticket-holds'].includes(name));
for(const path of ['/admin/reset','/admin/hook','/admin/gate','/admin/republish','/admin/inventory','/admin/revision/current'])for(const method of ['GET','POST']){
 const r=await fetch((process.env.TARGET_URL??'http://127.0.0.1:8787')+path,{method,...(method==='POST'?{body:'{}'}:{})});assert.equal(r.status,404,path+' '+method);
}
const ticket=name==='ticket-holds',id=uid('default'),event=uid('default-event');
if(ticket)await ok('/events/'+event+'/init',{capacity:50});
const faults={f1:true,f2:true,f3:true,test_sleep_ms:60000,job_duration_ms:60000,alarm_fault:'throw',ctor_throw_ms:60000,evict:true,stall:{match:'/',ms:60000,then:'fail'}};
await ok(ticket?'/holds':'/orders',ticket?{hold_id:id,event_id:event,seats:2,ack_noncancellable:['issue'],faults,...faults,TEST_HOOKS:'1'}:{order_id:id,items:[{sku:'water',qty:1}],ack_noncancellable:['notify'],faults,...faults,TEST_HOOKS:'1'});
await wait(async()=>(await json('/cycles/'+id+'/state')).tasks.some(t=>t.step==='supply'));
await ok(ticket?'/holds/'+id+'/confirm':'/orders/'+id+'/kitchen-confirm');
await wait(async()=>(await json('/cycles/'+id+'/state')).tasks.some(t=>t.step==='reconcile'),'fault sleep/retry ignored',10000);
await wait(async()=>{const js=await jobs(id);return js.length===2&&js.every(j=>j.state==='done');},'client job_duration ignored',6000);
await ok(ticket?'/holds/'+id+'/release':'/orders/'+id+'/cancel');
console.log(JSON.stringify({example:name,admin_404:true,client_faults_ignored:true,pass:true}));
