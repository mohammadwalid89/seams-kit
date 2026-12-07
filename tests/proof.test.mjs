import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {inconclusiveOrFailed, startupHealth, summarizeEvidence} from '../packages/proof/checks/evidence.mjs';
const good = {family:'RT1b',rule:'q3',outcome:'ran',pass:true,pass_strict:true,after_stop:{error:null}};
test('nested effects errors and strict block failures fail evidence', () => {
  assert.equal(inconclusiveOrFailed(good), false);
  assert.equal(summarizeEvidence([{...good,pass_strict:false}],1).summary.pass,false);
  for (const row of [ {...good,after_stop:{nested:[{error:'ledger lost'}]}}, {...good,before:{error:'state lost'}}, {...good,pass_strict:false}, {...good,pass_strict:null} ])
    assert.equal(inconclusiveOrFailed(row), true);
});
const run = (args, env) => new Promise(resolve => {
  const p = spawn(process.execPath,args,{env:{...process.env,...env},stdio:'ignore'});
  p.on('exit',code=>resolve(code));
});
test('unreachable independent ledger makes CLI exit 1 before running cases', async () => {
  const server=http.createServer(); await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const url=`http://127.0.0.1:${server.address().port}`;
  await new Promise(r=>server.close(r));
  const dir=mkdtempSync(path.join(tmpdir(),'seams-proof-test-'));
  try {assert.equal(await run(['packages/proof/bin/seams-proof.mjs','--target',url,'--families','rt1b','--limit','1','--out',path.join(dir,'out.jsonl')],{JOB_URL:url,PROXY_URL:url}),1);}
  finally {rmSync(dir,{recursive:true,force:true});}
});
test('failed inventory and status reads remain inconclusive even when callers swallow them', async () => {
  const server=http.createServer((req,res)=>{res.writeHead(503,{'content-type':'application/json'});res.end('{}');});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const url=`http://127.0.0.1:${server.address().port}`;
  const dir=mkdtempSync(path.join(tmpdir(),'seams-observation-test-')), errors=path.join(dir,'errors.jsonl'),raw=path.join(dir,'raw.jsonl');
  try {
    await assert.rejects(startupHealth({target:url,ledger:url,proxy:url}));
    assert.equal(await run(['--import','./packages/proof/transport.mjs','--input-type=module','-e',`for(const p of ['/planner/inventory','/cycles/x/status'])try{await fetch('${url}'+p)}catch{}`],{PW_URL:url,SEAMS_OBSERVATION_ERRORS:errors,SEAMS_OBSERVATION_RAW:raw}),0);
    const rows=readFileSync(errors,'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(rows.length,2);assert.ok(rows.every(r=>r.error.includes('503')));
    assert.ok(rows.some(r=>r.path.endsWith('/status')&&r.responses?.[0]?.body==='{}'));
    assert.equal(readFileSync(raw,'utf8').trim().split('\n').map(JSON.parse).filter(r=>r.path.endsWith('/status'))[0].body,'{}');
    const {summary}=summarizeEvidence([good],1,rows);
    assert.equal(summary.pass,false);assert.equal(summary.failed_or_inconclusive,1);
  } finally {server.closeAllConnections();await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true});}
});

test('RT1b normal_stop uses ordinary scoring with null strict result',()=>{
 const normal={...good,rule:'normal_stop',pass_strict:null};
 assert.equal(inconclusiveOrFailed(normal),false);
 assert.equal(summarizeEvidence([normal],1).summary.pass,true);
 for(const patch of [{pass:false},{late_writes:true},{silent_failure:true},{reached:false},{after_stop:{error:'unavailable'}}])
  assert.equal(inconclusiveOrFailed({...normal,...patch}),true);
});
test('Q3 requires an explicit true strict result, including when missing',()=>{
 for(const pass_strict of [false,null,undefined])assert.equal(inconclusiveOrFailed({...good,pass_strict}),true);
 const {pass_strict,...missing}=good;assert.equal(inconclusiveOrFailed(missing),true);
});
