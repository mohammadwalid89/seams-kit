#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {summarizeEvidence, startupHealth} from '../checks/evidence.mjs';
import {generate} from '../lib/gen.mjs';
const args=process.argv.slice(2), opts={};
if(args.includes('--help')) {
 console.log(`seams-proof --target <base URL> --families double-stop,lost-messages,retries,load,outside-jobs,outage,rt1,rt1b,rt2,rt3,rt4,rt5,rt6 --arms <names> --repeats N --out runs.jsonl
Options: --limit N (smoke only), --cases manifest.jsonl
Requires JOB_URL (direct independent ledger), PROXY_URL (fault proxy); target JOB_SERVER must use that proxy.
Default: full deterministic 200 cases per family, contract33, 2 repeats. RT1 uses its original fixed grid. RT1b–RT6 retain their original case counts (or --limit), once per arm.
Release gate: node scripts/release-gate.mjs (see package README).
Exit 1: failed, missing or inconclusive evidence, observation errors, or failed health checks. RT1b Q3 rows require pass_strict=true; normal_stop rows use ordinary scoring. Exit 2: invalid configuration.`); process.exit(0);
}
for(let i=0;i<args.length;i+=2) { if(!args[i].startsWith('--') || !args[i+1]) { console.error('Options require values'); process.exit(2); } opts[args[i].slice(2)]=args[i+1]; }
const allowed=['target','families','arms','repeats','out','limit','cases'];
if(Object.keys(opts).some(k=>!allowed.includes(k)) || !opts.target || !process.env.JOB_URL || !process.env.PROXY_URL) {console.error('Need --target, JOB_URL and PROXY_URL; see --help');process.exit(2);}
const families=(opts.families ?? 'double-stop,outside-jobs').split(',');
const map={'double-stop':'S2','lost-messages':'N2',retries:'R1',load:'S1','outside-jobs':'S6',outage:'S6',rt1:'RT1',rt1b:'RT1b',rt2:'RT2',rt3:'RT3',rt4:'RT4',rt5:'RT5',rt6:'RT6'};
if(families.some(f=>!map[f]) || !Number.isInteger(Number(opts.repeats ?? 2)) || Number(opts.repeats ?? 2)<1 || (opts.limit && (!Number.isInteger(Number(opts.limit)) || Number(opts.limit)<1))) {console.error('Invalid family, repeat count or limit');process.exit(2);}
const out=path.resolve(opts.out ?? 'runs.jsonl');
if(fs.existsSync(out)) {console.error('Output exists; choose a new path to avoid mixing evidence');process.exit(2);}
fs.mkdirSync(path.dirname(out),{recursive:true}); fs.writeFileSync(out,'');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'seams-proof-'));
const lib=fileURLToPath(new URL('../lib/',import.meta.url));
const rows=opts.cases ? fs.readFileSync(opts.cases,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : generate().open;
const arms=(opts.arms ?? 'contract33').split(',');
const observations=path.join(temp,'observation-errors.jsonl');
const rt6Snapshots=path.join(temp,'rt6-snapshots.jsonl');
const base={...process.env,SEAMS_OBSERVATION_ERRORS:observations,SEAMS_OBSERVATION_RAW:out+'.observations.jsonl',SEAMS_RT6_SNAPSHOTS:rt6Snapshots,PW_URL:opts.target,ARMS:arms.join(','),REPEATS:opts.repeats ?? '2',REPS:opts.repeats ?? '2',HARNESS:'v1.1'};
const run=(name,env)=>new Promise((resolve,reject)=>{const p=spawn(process.execPath,['--import',path.join(lib,'../transport.mjs'),path.join(lib,name)],{env:{...base,...env},stdio:'inherit'});p.on('error',reject);p.on('exit',c=>c===0?resolve():reject(new Error(`${name} exited ${c}`)));});
let expected=0;
try {
 await startupHealth({target:opts.target,ledger:process.env.JOB_URL,proxy:process.env.PROXY_URL,adminToken:process.env.ADMIN_TOKEN,labToken:process.env.LAB_TOKEN,skipWorker:families.length===1&&families[0]==='rt2'&&!!process.env.WRANGLER_CMD});
 for(const [i,f] of families.entries()) {
  const file=path.join(temp,`${i}.jsonl`), manifest=path.join(temp,`${i}-cases.jsonl`);
  if(/^rt(1b|[2-6])$/.test(f)) {const n=Number(opts.limit ?? {rt1b:14,rt2:8,rt3:12,rt4:8,rt5:10,rt6:12}[f]);expected+=n*arms.length;await run(`redteam-${f}.mjs`,{OUT:file,N:String(n)});}
  else if(f==='rt1') {expected+=42*arms.length*Number(base.REPEATS); await run('redteam-rt1.mjs',{OUT:file});}
  else {
   let selected=rows.filter(c=>c.family===map[f]);
   if(f==='outage') selected=selected.filter(c=>c.params.job_server_crash_during_cancel);
   if(opts.limit) selected=selected.slice(0,Number(opts.limit));
   if(!selected.length) throw new Error(`No cases for ${f}`);
   expected+=selected.length*arms.length*Number(base.REPEATS);
   fs.writeFileSync(manifest,selected.map(JSON.stringify).join('\n')+'\n');
   await run('run.mjs',{CASES:manifest,OUT:file,FAMILIES:map[f],OUTAGE:f==='outage'?'1':'0'});
  }
  if(f==='rt6') {
   const captures=fs.existsSync(rt6Snapshots)?fs.readFileSync(rt6Snapshots,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse):[];
   const rows=fs.readFileSync(file,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
   let index=0;
   for(const row of rows) if(row.outcome==='ran') Object.assign(row,captures[index++]??{});
   fs.writeFileSync(file,rows.map(JSON.stringify).join('\n')+'\n');
  }
  fs.appendFileSync(out,fs.readFileSync(file));
 }
 const results=fs.readFileSync(out,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
 const observationErrors=fs.existsSync(observations)?fs.readFileSync(observations,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse):[];
 if(observationErrors.length) fs.writeFileSync(out+'.inconclusive.json',JSON.stringify(observationErrors,null,2)+'\n');
 const {bad,summary}=summarizeEvidence(results,expected,observationErrors);
 console.table([...new Set(results.map(r=>r.family))].map(family=>{
  const rows=results.filter(r=>r.family===family);
  return {family,rows:rows.length,failed_or_inconclusive:rows.filter(r=>bad.includes(r)).length};
 }));
 console.log(JSON.stringify(summary));process.exitCode=summary.pass?0:1;
} catch(e) {console.error(e.message);process.exitCode=1;} finally {fs.rmSync(temp,{recursive:true,force:true});}
