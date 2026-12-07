import {test} from 'node:test';
import assert from 'node:assert/strict';
import {observeStatus,STATUS_OBSERVATION_ATTEMPTS} from '../packages/proof/observation.mjs';
test('transient Workflows status error is retried and raw bodies retained',async()=>{
 let calls=0;
 const result=await observeStatus(async()=>Response.json(++calls===1?{error:'temporarily unavailable'}:{status:'terminated'}),async()=>{});
 assert.equal(calls,2);assert.match(result.responses[0].body,/temporarily unavailable/);
 assert.equal((await result.response.json()).status,'terminated');
});
test('persistent status error stays inconclusive after bounded attempts',async()=>{
 let calls=0;
 await assert.rejects(observeStatus(async()=>{calls++;return Response.json({error:'temporarily unavailable'});},async()=>{}),e=>{
  assert.equal(e.responses.length,STATUS_OBSERVATION_ATTEMPTS);
  assert.ok(e.responses.every(r=>r.body.includes('temporarily unavailable')));
  return true;
 });
 assert.equal(calls,STATUS_OBSERVATION_ATTEMPTS);
});
test('a final unknown status is preserved and cannot satisfy proof scoring',async()=>{
 const result=await observeStatus(async()=>Response.json({status:'unknown'}),async()=>{});
 assert.equal((await result.response.json()).status,'unknown');
 const {inconclusiveOrFailed}=await import('../packages/proof/checks/evidence.mjs');
 assert.equal(inconclusiveOrFailed({outcome:'ran',pass:false,left_active:['workflow']}),true);
});

test('an errored workflow status with its own error object is a valid terminal observation', async () => {
  const body = JSON.stringify({status:'errored', output:null, error:{message:'test retry delay', name:'Error'}});
  let calls = 0;
  const {responses} = await observeStatus(async () => { calls++; return new Response(body, {status:200}); }, async () => {});
  assert.equal(calls, 1); assert.equal(responses.length, 1);
});
test('a top-level error on a non-errored status is still an invalid observation', async () => {
  const body = JSON.stringify({status:'running', error:{message:'boom'}});
  await assert.rejects(observeStatus(async () => new Response(body, {status:200}), async () => {}), /invalid observation response/);
});
