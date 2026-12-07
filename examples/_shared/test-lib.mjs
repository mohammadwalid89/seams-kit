import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {check,fromHTML,fromMD,fromJSON} from '../../dist/packages/parity/src/index.js';
export {assert};
export const base=process.env.TARGET_URL??'http://127.0.0.1:8787',ledger=process.env.JOB_URL??'http://127.0.0.1:8790',proxy=process.env.PROXY_URL??'http://127.0.0.1:8791';
export const pause=ms=>new Promise(r=>setTimeout(r,ms));
export const uid=label=>label+'-'+Date.now()+'-'+Math.random().toString(16).slice(2,8);
export async function json(path){const r=await fetch(base+path);assert.equal(r.status,200,path);return r.json();}
export const post=(path,body={})=>fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
export async function ok(path,body={},status=200){const r=await post(path,body);const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b;}
export async function wait(fn,label='condition',ms=10000,poll=40){const until=Date.now()+ms;do{if(await fn())return;await pause(poll);}while(Date.now()<until);throw Error('timeout: '+label);}
export const jobs=async key=>{const r=await fetch(ledger+'/jobs-all?cycle='+encodeURIComponent(key));assert.equal(r.status,200);return r.json();};
export const fault=body=>fetch(proxy+'/_faults',{method:'POST',body:JSON.stringify(body)});
export const resetFault=()=>fetch(proxy+'/_reset',{method:'POST'});
export function d1(example,sql,params=[]){
 const state=process.env.LOCAL_STATE??`/tmp/seams-${example==='ticket-holds'?'tickets':'restaurant'}-state`;
 const script=`import sqlite3,glob,json,sys\nfiles=[p for p in glob.glob(sys.argv[1]+'/v3/d1/**/*.sqlite',recursive=True) if not p.endswith('/metadata.sqlite')]\nassert len(files)==1,files\nc=sqlite3.connect(files[0],timeout=10);c.row_factory=sqlite3.Row\nr=c.execute(sys.argv[2],json.loads(sys.argv[3]));out=[dict(x) for x in r.fetchall()];c.commit();print(json.dumps(out))`;
 return JSON.parse(execFileSync('python3',['-c',script,state,sql,JSON.stringify(params)],{encoding:'utf8'}));
}
export async function parity(path){
 const responses=await Promise.all([path,path+'.md',path+'.json','/.well-known/parity'].map(p=>fetch(base+p)));
 responses.forEach(r=>assert.equal(r.status,200));
 const rev=responses[0].headers.get('x-revision');assert.ok(rev);responses.forEach(r=>assert.equal(r.headers.get('x-revision'),rev));
 const [html,md,j,doc]=await Promise.all(responses.map(r=>r.text()));const auth=fromJSON(j);
 assert.equal(check(auth,fromHTML(html)).parity,true);assert.equal(check(auth,fromMD(md)).parity,true);assert.equal(JSON.parse(doc).revision,rev);
 return auth;
}
const gates=new Map();
export async function gate(cycle,point,state='hold'){if(state==='hold')gates.set(cycle+':'+point,{cycle,point});else gates.delete(cycle+':'+point);return ok('/admin/gate',{cycle,point,state});}
export async function reached(cycle,point){await wait(async()=>(await json(`/admin/gate?cycle=${encodeURIComponent(cycle)}&point=${point}`)).state==='reached','gate '+point);}
export async function heldSubmission(id,stopPath){
 await fault({match:'/jobs',hang_ms:700});
 const stats=await(await fetch(proxy+'/_stats')).json();
 const pending=fetch(proxy+'/jobs',{method:'POST',body:JSON.stringify({cycle_id:id,idem_key:id+':held',duration_ms:60000})});
 await wait(async()=>(await(await fetch(proxy+'/_stats')).json()).delayed>stats.delayed,'submission held');
 await ok(stopPath);
 const result=await pending;assert.equal(result.status,409);assert.equal((await result.json()).error,'cycle fenced');assert.deepEqual(await jobs(id),[]);await resetFault();
}
export async function abortStop(id,path,example){
 await fault({match:'/cancel',latency_ms:300});
 const controller=new AbortController();const pending=fetch(base+path,{method:'POST',body:'{}',signal:controller.signal});setTimeout(()=>controller.abort(),20);
 await assert.rejects(pending);const start=Date.now();
 await wait(async()=>{const row=d1(example,'SELECT body FROM seams_receipts WHERE id=?',[id])[0];return row&&JSON.parse(row.body).verdict==='stopped';},'durable aborted stop',10000);
 assert.ok(Date.now()-start<=10000);assert.ok((await jobs(id)).every(j=>j.state==='cancelled'));
 assert.equal(d1(example,'SELECT finished FROM seams_intents WHERE id=?',[id])[0].finished,1);
 assert.ok(['terminated','complete'].includes((await json('/cycles/'+id+'/status')).status));await resetFault();
}
export async function run(cases,after=async()=>{}){
 await ok('/admin/reset');
 const cleared=await fetch(ledger+'/reset',{method:'POST'});assert.equal(cleared.status,200);
 let failures=0;
 for(const [id,test]of cases){try{await resetFault();await test();await after();console.log(JSON.stringify({case:id,pass:true}));}catch(error){failures++;console.error(JSON.stringify({case:id,pass:false,error:String(error),stack:error.stack}));try{await after();}catch(e){console.error(String(e));}}finally{for(const g of gates.values())await ok('/admin/gate',{...g,state:'release'});gates.clear();}}
 await resetFault();if(failures)process.exitCode=1;
}
