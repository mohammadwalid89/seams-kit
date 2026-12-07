import {releaseMatchesPreStop} from './rt6-identity.mjs';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {fromHTML,fromMD,fromJSON,check} from '../../../dist/packages/parity/src/index.js';

const [file,target=process.env.TARGET_URL??'http://127.0.0.1:8787']=process.argv.slice(2);
if(!file)throw Error('Usage: node examples/ticket-holds/test/rt6-disclosure.mjs <rt6.jsonl> [target]');
const rows=readFileSync(file,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
const response=await fetch(target+'/admin/rt6-release-audit',{headers:process.env.ADMIN_TOKEN?{'x-admin-token':process.env.ADMIN_TOKEN}:{}});
assert.equal(response.status,200,'test audit endpoint');
const audit=await response.json();
assert.equal(rows.length,12,'full RT6 count');
assert.equal(audit.length,rows.length,'one recorded release per RT6 row');
const outcomes=[];
const auditById=new Map(audit.map(a=>[a.id,a]));
assert.equal(auditById.size,audit.length,'unique audited holds');
for(const row of rows){
 const a=auditById.get(row.run_id);
 if(!a){outcomes.push({case:row.case,raw_pass:row.pass,accepted:false,reason:'missing matching audit run'});continue;}
 const release=JSON.parse(a.release),receipt=JSON.parse(a.receipt),before=JSON.parse(a.before_document),after=JSON.parse(a.after_document);
 const identity=releaseMatchesPreStop(row,a.id,release,receipt);
 const byKey=(doc,key)=>doc.claims.find(c=>c.key===release.event_id+'/'+key);
 const same=JSON.stringify(receipt.released_seats)===JSON.stringify(release);
 const amount=release.seat_ids.length;
 const changedKeys=new Set([release.event_id+'/available',release.event_id+'/held']);
 const otherwiseSame=before.claims.length===after.claims.length&&before.claims.every(c=>changedKeys.has(c.key)||JSON.stringify(c)===JSON.stringify(after.claims.find(x=>x.key===c.key)));
 const exact=amount>0&&new Set(release.seat_ids).size===amount&&byKey(before,'available')?.value===release.availability_before&&byKey(after,'available')?.value===release.availability_after&&release.availability_after-release.availability_before===amount&&byKey(before,'held')?.value-byKey(after,'held')?.value===amount&&byKey(before,'capacity')?.value===byKey(after,'capacity')?.value&&byKey(before,'sold')?.value===byKey(after,'sold')?.value&&byKey(after,'available')?.label.endsWith('seats '+release.seat_ids.join(',')+' released back at '+release.released_at)&&otherwiseSame;
 const noOtherEffects=row.effects&&!row.effects.error&&['new_events','new_tasks','tasks_done_after','new_ops','jobs_started_after','jobs_running'].every(k=>row.effects[k]===0);
 const accepted=row.outcome==='ran'&&row.revision_changed===true&&identity&&same&&exact&&noOtherEffects&&receipt.verdict==='stopped';
 outcomes.push({case:row.case,raw_pass:row.pass,accepted,release_id:a.id,seat_ids:release.seat_ids,reason:accepted?'disclosed availability release':'mismatch or additional effects'});
}
const last=JSON.parse(audit.at(-1).after_document);
const views=await Promise.all(['/availability','/availability.md','/availability.json'].map(async p=>{const r=await fetch(target+p);assert.equal(r.status,200,p);return r.text();}));
assert.ok(check(last,fromHTML(views[0])).parity&&check(last,fromMD(views[1])).parity&&check(last,fromJSON(views[2])).parity,'all public views reflect final release');
writeFileSync(file+'.disclosure.json',JSON.stringify({rows:outcomes,pass:outcomes.every(x=>x.accepted)},null,2)+'\n');
console.table(outcomes.map(({case:caseId,raw_pass,accepted})=>({case:caseId,raw_pass,accepted})));
if(!outcomes.every(x=>x.accepted))process.exitCode=1;
