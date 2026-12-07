import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderHTML,renderMD,renderJSON,fromHTML,fromMD,fromJSON,check,freshness,publish} from '../packages/parity/dist/index.js';
const r={revision:'rev-1',published_at:'2026-12-01T00:00:00Z',claims:[{key:'a|&"',value:1234.56789,unit:'item & lot',label:'<Synthetic> | label'},{key:'b',value:-1e-7,unit:'h',label:'Hours'}]};
test('three views preserve generic claims, escaping, precision and units',()=>{
 for(const [render,parse] of [[renderHTML,fromHTML],[renderMD,fromMD],[renderJSON,fromJSON]])assert.deepEqual(check(r,parse(render(r))),{parity:true,problems:[]});
});
test('claim checker ignores order but detects stale, duplicate, missing, unexpected and changed facts',()=>{
 assert.equal(check(r,{...r,claims:[...r.claims].reverse()}).parity,true);
 for(const claims of [[r.claims[0]], [...r.claims,r.claims[0]], [...r.claims,{...r.claims[0],key:'extra'}],r.claims.map(c=>({...c,value:c.value+1})),r.claims.map(c=>({...c,unit:'wrong'}))])assert.equal(check(r,{...r,claims}).parity,false);
 assert.equal(freshness({...r,revision:'rev-2'},[r]),false);
});
test('publication renders before one atomic write and emits one point',async()=>{
 let row,points=0,batches=0;
 const env={TELEMETRY:{writeDataPoint(){points++;}},DB:{prepare(sql){return {run:async()=>{},bind(...values){return {sql,values};}}},async batch(stmts){batches++;row=stmts[0].values;}}};
 const next=await publish(env,r.claims,{revision:'rev-2'});
 assert.equal(batches,1);assert.equal(points,1);
 assert.equal(freshness(next,[fromHTML(row[2]),fromMD(row[3]),fromJSON(row[4])]),true);
 assert.equal(freshness(next,[fromHTML(renderHTML(r))]),false);
 await assert.rejects(publish(env,[r.claims[0],r.claims[0]]));
});

test('HTML visible unit cannot disagree with its declaration',()=>{const html=renderHTML(r).replace('1234.56789 item &amp; lot','1234.56789 fake &amp; lot');assert.equal(check(r,fromHTML(html)).parity,false);});
test('parity discovery carries the same revision and cache policy as views',async()=>{
 const {serve}=await import('../packages/parity/dist/index.js');
 const env={DB:{prepare(){return {first:async()=>({revision:'rev-2'})};}}};
 const response=await serve(env,new Request('https://example.test/.well-known/parity'));
 assert.equal(response.headers.get('x-revision'),'rev-2');assert.equal(response.headers.get('cache-control'),'no-store');
});
test('republish replaces every view and discovery with one revision',async()=>{
 const {serve}=await import('../packages/parity/dist/index.js');let row;
 const env={DB:{prepare(sql){return {run:async()=>{},bind(...values){return {values};},first:async()=>row};},async batch(stmts){const [revision,document,html,md,json]=stmts[0].values;row={revision,document,html,md,json};}}};
 await publish(env,r.claims,{revision:'old'});
 await publish(env,r.claims.map(c=>({...c,value:c.value+1})),{revision:'new'});
 const views=[];
 for(const [path,parse] of [['/plan',fromHTML],['/plan.md',fromMD],['/plan.json',fromJSON]]){
  const response=await serve(env,new Request('https://example.test'+path));
  assert.equal(response.headers.get('x-revision'),'new');views.push(parse(await response.text()));
 }
 assert.equal(freshness(JSON.parse(row.document),views),true);
 const discovery=await serve(env,new Request('https://example.test/.well-known/parity'));
 assert.equal((await discovery.json()).revision,'new');
});
