import {test} from 'node:test';
import assert from 'node:assert/strict';
import {read} from '../packages/readers/dist/index.js';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const header=JSON.parse(readFileSync(new URL('../packages/readers/assets/own-v2.json',import.meta.url)));
const layout=JSON.parse(readFileSync(new URL('../packages/readers/assets/layout.json',import.meta.url)));
const bytes=readFileSync(new URL('../packages/readers/assets/own-v2.bin',import.meta.url));
const weights=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
const out=join(tmpdir(),'seams-reader-generator-'+process.pid+'.mjs');
await build({entryPoints:['templates/omega-water/src/pod/generate.ts'],outfile:out,bundle:true,platform:'node',format:'esm'});
const {generateRouteDay}=await import(pathToFileURL(out));
const slips=generateRouteDay(93022,'R1','2026-12-04').record.slips;
const render=(slip,seed=1)=>{const j=JSON.parse(execFileSync('python3',['templates/omega-water/test/fixtures/render-slip.py','/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',String(seed)],{input:JSON.stringify(slip),encoding:'utf8'}));return {gray:{width:j.width,height:j.height,data:Buffer.from(j.gray_b64,'base64')}};};
const env={READER_HEADER:header,READER_WEIGHTS:weights};
const uncertainImage=()=>{
 const image=render({...slips[1],signature:false});
 // Obscure the generated slip number as a damaged scan would, leaving a real bitmap.
 const [x0,y0,x1,y1]=layout.slip_no;
 for(let y=y0-6;y<y1+6;y++) image.gray.data.fill(250,y*image.gray.width+x0-6,y*image.gray.width+x1+6);
 return image;
};
test('generated unsigned slip cannot be closed by mocked Clairic',async()=>{
 let calls=0;
 const image=uncertainImage();
 const AI={async run(model,input){calls++;assert.equal(model,'@cf/cloudflare/clairic-flash');assert.ok(input.fields.slip_no);return {model:'clairic-flash',answers:{slip_no:{value:1234,confidence:0.99}}};}};
 const result=await read({...env,AI},{...image,encoded:'data:image/png;base64,AA=='},layout);
 assert.equal(calls,1);
 assert.equal(result.outcome,'hold');
 assert.equal(result.fields.slip_no,'1234');
 assert.ok(result.holds.includes('no_signature'));
});
test('generated uncertain slip without fallback goes to a person hold',async()=>{
 const result=await read(env,uncertainImage(),layout);
 assert.equal(result.outcome,'hold');
 assert.ok(result.holds.some(h=>h.startsWith('person:')));
});
test('generated low-confidence slip falls back then goes to a person',async()=>{
 let calls=0;
 const image=uncertainImage();
 const AI={async run(model,input){calls++;assert.equal(model,'@cf/cloudflare/clairic-flash');assert.ok(input.fields.slip_no);return {model:'clairic-flash',answers:{slip_no:{value:1234,confidence:0.1}}};}};
 const result=await read({...env,AI},{...image,encoded:'data:image/png;base64,AA=='},layout);
 assert.equal(calls,1);
 assert.equal(result.outcome,'hold');
 assert.ok(result.escalated.includes('slip_no'));
 assert.ok(result.holds.includes('person:slip_no'));
});
test('rendered synthetic slip text is read by the local model',async()=>{
 const slip=slips[1],result=await read(env,render(slip),layout);
 assert.equal(result.outcome,'ok');
 assert.equal(result.fields.slip_no,slip.slip_no);
 assert.equal(result.fields.total,slip.total_written);
 assert.equal(result.fields.cash,slip.cash);
 assert.equal(result.fields['qty:refill-19l'],slip.lines[0].delivered);
});
test('reader accuracy is measured on five generated slips',async()=>{
 let exact=0,closed=0;
 for(const slip of slips.slice(0,5)){
  const result=await read(env,render(slip),layout);
  const match=result.fields.slip_no===slip.slip_no&&result.fields.total===slip.total_written&&result.fields.cash===slip.cash&&result.fields.signature===true&&slip.lines.every(l=>result.fields[`qty:${l.sku}`]===l.delivered&&result.fields[`empties:${l.sku}`]===l.empties);
  if(match)exact++;
  if(match&&result.outcome==='ok')closed++;
 }
 console.log(JSON.stringify({generated_slips:5,exact_fields:exact,eligible_to_close:closed}));
 assert.ok(exact>=1);
});
