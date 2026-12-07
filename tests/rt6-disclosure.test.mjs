import {test} from 'node:test';
import assert from 'node:assert/strict';
import {releaseMatchesPreStop} from '../examples/ticket-holds/test/rt6-identity.mjs';
const row={run_id:'RT6-contract33-123',event_id:'proof-event',held_before_stop:{seats:[{id:1,owner:'RT6-contract33-123',state:'held'},{id:2,owner:'RT6-contract33-123',state:'held'},{id:10000,owner:null,state:'available'}],holds:[{hold_id:'RT6-contract33-123',state:'held'}]}};
const release={event_id:'proof-event',hold_id:row.run_id,seat_ids:[1,2]};
const receipt={runId:row.run_id,released_seats:release};
test('RT6 disclosure binds the actual run, event and independently held seats',()=>{
 assert.ok(releaseMatchesPreStop(row,row.run_id,release,receipt));
 assert.equal(releaseMatchesPreStop(row,row.run_id,{...release,hold_id:'WRONG-HOLD'},{...receipt,released_seats:{...release,hold_id:'WRONG-HOLD'}}),false);
 assert.equal(releaseMatchesPreStop(row,row.run_id,{...release,seat_ids:[10000,2]},{...receipt,released_seats:{...release,seat_ids:[10000,2]}}),false);
});

test('full RT6 checker rejects matching forged receipt copies for wrong hold and seat',async()=>{
 const {createServer}=await import('node:http');
 const {spawn}=await import('node:child_process');
 const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {renderHTML,renderMD,renderJSON}=await import('../dist/packages/parity/src/index.js');
 const time='2026-12-06T00:00:00.000Z', event='proof-event';
 const doc=(available,held,label)=>({revision:'rev-'+available,published_at:time,claims:[
  {key:event+'/available',value:available,unit:'seats',label},
  {key:event+'/held',value:held,unit:'seats',label:'held'},
  {key:event+'/capacity',value:1000,unit:'seats',label:'capacity'},
  {key:event+'/sold',value:0,unit:'seats',label:'sold'}]});
 const rows=[],audits=[];
 for(let i=0;i<12;i++){
  const id='RT6-contract33-'+i, release={event_id:event,hold_id:id,seat_ids:[1],released_at:time,availability_before:999,availability_after:1000};
  rows.push({case:i,run_id:id,event_id:event,held_before_stop:{seats:[{id:1,owner:id,state:'held'},{id:10000,owner:null,state:'available'}],holds:[{hold_id:id,state:'held'}]},outcome:'ran',revision_changed:true,effects:{new_events:0,new_tasks:0,tasks_done_after:0,new_ops:0,jobs_started_after:0,jobs_running:0}});
  audits.push({id,release:JSON.stringify(release),receipt:JSON.stringify({runId:id,verdict:'stopped',released_seats:release}),before_document:JSON.stringify(doc(999,1,'available')),after_document:JSON.stringify(doc(1000,0,'available seats 1 released back at '+time))});
 }
 const dir=mkdtempSync(join(tmpdir(),'seams-rt6-checker-')),file=join(dir,'rt6.jsonl');
 writeFileSync(file,rows.map(JSON.stringify).join('\n')+'\n');
 let active=audits;
 const views=[renderHTML(doc(1000,0,'available seats 1 released back at '+time)),renderMD(doc(1000,0,'available seats 1 released back at '+time)),renderJSON(doc(1000,0,'available seats 1 released back at '+time))];
 const server=createServer((req,res)=>{
  const body=req.url==='/admin/rt6-release-audit'?JSON.stringify(active):({'/availability':views[0],'/availability.md':views[1],'/availability.json':views[2]})[req.url];
  res.writeHead(body===undefined?404:200,{'content-type':req.url?.endsWith('.json')?'application/json':'text/plain'});res.end(body??'');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const run=()=>new Promise(resolve=>{const p=spawn(process.execPath,['examples/ticket-holds/test/rt6-disclosure.mjs',file,`http://127.0.0.1:${server.address().port}`],{stdio:'ignore'});p.on('exit',resolve);});
 try{
  assert.equal(await run(),0,'baseline');
  active=structuredClone(audits);for(const a of active){const r=JSON.parse(a.release),c=JSON.parse(a.receipt);r.hold_id='WRONG-HOLD';c.released_seats=r;a.release=JSON.stringify(r);a.receipt=JSON.stringify(c);}
  assert.equal(await run(),1,'wrong hold ID');
  active=structuredClone(audits);const a=active[0],r=JSON.parse(a.release),c=JSON.parse(a.receipt),after=JSON.parse(a.after_document);r.seat_ids=[10000];c.released_seats=r;after.claims.find(x=>x.key===event+'/available').label='available seats 10000 released back at '+time;a.release=JSON.stringify(r);a.receipt=JSON.stringify(c);a.after_document=JSON.stringify(after);
  assert.equal(await run(),1,'seat 1 replaced by 10000');
 } finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));rmSync(dir,{recursive:true,force:true});}
});
