import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {read} from '../packages/readers/dist/index.js';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';

const dir=mkdtempSync(join(tmpdir(),'seams-omega-'));
const out=join(dir,'operations.mjs');
await build({entryPoints:['templates/omega-water/src/pod/generate.ts'],outfile:out,bundle:true,platform:'node',format:'esm'});
const {generateDay,generateRouteDay,OK_KINDS,BAD_KINDS,EXPECTED_CODE}=await import(pathToFileURL(out));
const recOut=join(dir,'reconcile.mjs');
await build({entryPoints:['templates/omega-water/src/pod/reconcile.ts'],outfile:recOut,bundle:true,platform:'node',format:'esm'});
const {reconcile}=await import(pathToFileURL(recOut));

test('synthetic full day has multiple routes and operational exceptions',()=>{
 const day=generateDay(17,'2026-12-04',4,1);
 assert.equal(day.length,4);
 assert.ok(day.every(x=>x.record.slips.length>=25 && x.record.gate_out_photo && x.record.gate_in_photo));
 assert.ok(day.some(x=>x.truth.planted_bad.length));
});
test('recorded exceptions close; contradictions hold under independent reconciliation',()=>{
 for(const kind of OK_KINDS){
  const {record}=generateRouteDay(101,'R1','2026-12-04',{ok:[kind]});
  assert.equal(reconcile(record).status,'close',kind);
 }
 for(const kind of BAD_KINDS){
  const {record}=generateRouteDay(101,'R1','2026-12-04',{bad:[kind]});
  const outcome=reconcile(record);
  assert.equal(outcome.status,'hold',kind);
  assert.ok(outcome.holds.some(h=>h.code===EXPECTED_CODE[kind]),kind);
 }
});
test('gate photo and cash float are required to close',()=>{
 const {record}=generateRouteDay(1,'R1','2026-12-04');
 record.gate_in_photo='';record.cash_float_end+=1;
 assert.deepEqual(new Set(reconcile(record).holds.map(h=>h.code)),new Set(['gate_photo','cash_float']));
});
test('generated slip bitmap is read and its printed values agree with the record',async()=>{
 const {record}=generateRouteDay(93022,'R1','2026-12-04');
 const slip=record.slips[1];
 const header=JSON.parse(readFileSync('packages/readers/assets/own-v2.json'));
 const layout=JSON.parse(readFileSync('packages/readers/assets/layout.json'));
 const bytes=readFileSync('packages/readers/assets/own-v2.bin');
 const weights=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
 const j=JSON.parse(execFileSync('python3',['templates/omega-water/test/fixtures/render-slip.py','/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf','1'],{input:JSON.stringify(slip),encoding:'utf8'}));
 const result=await read({READER_HEADER:header,READER_WEIGHTS:weights},{gray:{width:j.width,height:j.height,data:Buffer.from(j.gray_b64,'base64')}},layout);
 assert.equal(result.outcome,'ok');
 assert.equal(result.fields.slip_no,slip.slip_no);
 assert.equal(result.fields.total,slip.total_written);
 assert.equal(result.fields['qty:refill-19l'],slip.lines[0].delivered);
 assert.equal(reconcile(record).status,'close');
});
process.on('exit',()=>rmSync(dir,{recursive:true,force:true}));
