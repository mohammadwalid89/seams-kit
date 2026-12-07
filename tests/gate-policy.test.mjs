import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {hostedGate,localGate} from '../scripts/gate-policy.mjs';

test('local 100 ms budget remains a gate; hosted latency is measured while rows and security remain gates',()=>{
 const dir=mkdtempSync(join(tmpdir(),'seams-gate-policy-'));
 try {
  const hard=Array.from({length:18},(_,i)=>({case_id:`case-${i}`}));
  const cases=hard.flatMap((h,i)=>[0,1].map(rep=>({case_id:h.case_id,rep,family:i<6?'S2':'S6',outcome:'ran',pass:true,stop_ms:1500})));
  const outage=cases.filter(c=>c.family==='S6'&&c.rep===0);
  const write=(name,rows)=>writeFileSync(join(dir,name),rows.map(JSON.stringify).join('\n')+'\n');
  write('hard.jsonl',hard);write('cases.jsonl',cases);write('outage-out.jsonl',outage);
  write('bench.jsonl',Array.from({length:20},()=>({stop_ms:1510,jobs_left:0})));
  write('sec.jsonl',Array.from({length:11},()=>({ok:true})));
  const local=spawnSync('python3',['packages/proof/lib/gate.py',dir,'100','2000'],{encoding:'utf8'});
  assert.equal(local.status,1);
  const source=JSON.parse(readFileSync(join(dir,'gate.json')));
  assert.equal(localGate(source,0).pass,false);
  assert.equal(localGate({...source,pass:true},1).pass,false);
  source.bench_p95_ms=1510;
  source.proof_cli_exit=0;
  const getMs=Array.from({length:20},()=>25);
  const hosted=hostedGate(source,cases,hard,outage,getMs);
  assert.equal(hosted.pass,true);
  assert.equal(hosted.stop_median_ms,1510);
  assert.equal(hosted.stop_p95_ms,1510);
  assert.equal(hosted.llms_get_median_ms,25);
  assert.equal(hostedGate({...source,security_ok:10},cases,hard,outage,getMs).pass,false);
  assert.equal(hostedGate({...source,proof_cli_exit:1},cases,hard,outage,getMs).pass,false);
  assert.equal(hostedGate(source,cases.slice(1),hard,outage,getMs).pass,false);
  assert.equal(hostedGate(source,[...cases.slice(1),cases[1]],hard,outage,getMs).pass,false);
  write('bench.jsonl',Array.from({length:20},()=>({stop_ms:90,jobs_left:0})));
  const localFast=spawnSync('python3',['packages/proof/lib/gate.py',dir,'100','2000'],{encoding:'utf8'});
  assert.equal(localFast.status,0);
  assert.equal(localGate(JSON.parse(readFileSync(join(dir,'gate.json'))),0).pass,true);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
