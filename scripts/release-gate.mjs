import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {generate} from '../packages/proof/lib/gen.mjs';
import {hostedGate,localGate} from './gate-policy.mjs';
const hosted=process.argv.includes('--hosted');
if(process.argv.some(arg=>arg!=='--hosted'&&arg.startsWith('--'))) throw new Error('Usage: release-gate.mjs [--hosted]');
const required=['TARGET','SECURITY_TARGET','JOB_URL','PROXY_URL','JOB_SECRET','STOP_TOKEN'];
if(required.some(k=>!process.env[k])) throw new Error(`Required: ${required.join(', ')}`);
const out=path.resolve(process.env.GATE_OUT ?? `runs/gate-${Date.now()}`);
if(fs.existsSync(out)) throw new Error('Gate output directory must be new');
fs.mkdirSync(out,{recursive:true});
const probe=await fetch(new URL('/admin/hook',process.env.TARGET),{headers:process.env.ADMIN_TOKEN?{'x-admin-token':process.env.ADMIN_TOKEN}:{},signal:AbortSignal.timeout(5000)});
if(process.env.TARGET===process.env.SECURITY_TARGET||!probe.ok){
 const reason=process.env.TARGET===process.env.SECURITY_TARGET?'preview and security targets must be separate':'target lacks authenticated test hooks';
 fs.writeFileSync(path.join(out,'preflight.json'),JSON.stringify({target:process.env.TARGET,security_target:process.env.SECURITY_TARGET,hook_status:probe.status,reason},null,2)+'\n');
 throw new Error(`Release gate preflight: ${reason}`);
}
const all=generate().open, s6=all.filter(r=>r.family==='S6');
// Original stop-gate.sh selection, in its original order.
const hard=[...s6.filter(r=>r.params.job_server_crash_during_cancel).slice(0,6),...s6.filter(r=>r.params.cancel_loss_pct>=5&&!r.params.job_server_crash_during_cancel).slice(0,6),...all.filter(r=>r.family==='S2'&&r.params.stops===5&&r.params.gap_ms===0).slice(0,6)];
fs.writeFileSync(path.join(out,'hard.jsonl'),hard.map(JSON.stringify).join('\n')+'\n');
const run=(bin,args,env={})=>new Promise((resolve,reject)=>{const p=spawn(bin,args,{stdio:'inherit',env:{...process.env,...env}});p.on('error',reject);p.on('exit',code=>resolve(code));});
const arm=process.env.ARM ?? 'contract31';
// Require both the frozen row verifier and the CLI's supplemental observation checks.
const proof=await run(process.execPath,['packages/proof/bin/seams-proof.mjs','--target',process.env.TARGET,'--families','double-stop,outside-jobs,outage','--arms',arm,'--repeats','2','--cases',path.join(out,'hard.jsonl'),'--out',path.join(out,'combined.jsonl')]);
const combined=fs.readFileSync(path.join(out,'combined.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
fs.writeFileSync(path.join(out,'cases.jsonl'),combined.filter(r=>!r.outage).map(JSON.stringify).join('\n')+'\n');
// Source gate uses one repeat for outage; retain exactly rep 0 for its verifier.
fs.writeFileSync(path.join(out,'outage-out.jsonl'),combined.filter(r=>r.outage&&r.rep===0).map(JSON.stringify).join('\n')+'\n');
const preload=path.resolve('packages/proof/transport.mjs');
const bench=await run(process.execPath,['--import',preload,'packages/proof/lib/bench.mjs'],{PW_URL:process.env.TARGET,JOB_PROXY_PORT:process.env.JOB_PROXY_PORT??'8791',N:'20',ARMS:arm,WHAT:'stop',OUT:path.join(out,'bench.jsonl')});
// Run security without the preload: it must test missing/wrong stop credentials as written.
const security=await run(process.execPath,['packages/proof/lib/sectest.mjs'],{PW_URL:process.env.SECURITY_TARGET,OUT:path.join(out,'sec.jsonl')});
if(bench!==0 || security!==0) throw new Error('Bench or security process failed; gate incomplete');
const localResult=await run('python3',['packages/proof/lib/gate.py',out,process.env.BUDGET_MS??'100',process.env.MAX_MS??'2000']);
if(!hosted){
 const result=localGate(JSON.parse(fs.readFileSync(path.join(out,'gate.json'),'utf8')),proof);
 fs.writeFileSync(path.join(out,'gate.json'),JSON.stringify(result,null,2)+'\n');
 process.exitCode=result.pass?0:1;
}
else {
 // Mohammad's Dec 6 owner decision: hosted stop latency is reported, not scored.
 // Row counts, all stop/security outcomes, and the 11 security checks remain gates.
 const getMs=[];
 for(let i=0;i<20;i++){
   const start=performance.now();
   const response=await fetch(new URL('/llms.txt',process.env.TARGET),{signal:AbortSignal.timeout(5000)});
   if(!response.ok) throw new Error(`GET /llms.txt returned ${response.status}`);
   await response.arrayBuffer();
   getMs.push(performance.now()-start);
 }
 const read=name=>fs.readFileSync(path.join(out,name),'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
 const source=JSON.parse(fs.readFileSync(path.join(out,'gate.json'),'utf8'));
 source.proof_cli_exit=proof;
 const benchMs=read('bench.jsonl').map(row=>row.stop_ms).sort((a,b)=>a-b);
 source.bench_p95_ms=benchMs[Math.ceil(.95*benchMs.length)-1];
 const result=hostedGate(source,read('cases.jsonl'),read('hard.jsonl'),read('outage-out.jsonl'),getMs);
 fs.writeFileSync(path.join(out,'get-llms.json'),JSON.stringify({path:'/llms.txt',samples_ms:getMs},null,2)+'\n');
 fs.writeFileSync(path.join(out,'gate.json'),JSON.stringify(result,null,2)+'\n');
 console.log(JSON.stringify(result));
 process.exitCode=result.pass?0:1;
}
