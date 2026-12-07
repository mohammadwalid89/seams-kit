import {test} from 'node:test';import assert from 'node:assert/strict';
import {stop} from '../packages/stop/dist/index.js';
import {record,toOTel} from '../packages/telemetry/dist/index.js';
import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';

test('telemetry does not fail operations; event exports timestamp and typed attributes',()=>{const e={operation:'stop',runId:'x',verdict:'still_running',duration_ms:3};record({TELEMETRY:{writeDataPoint(){throw Error('offline');}}},e);assert.equal(toOTel(e,1).timeUnixNano,'1000000');});
test('ported evidence modules match frozen source digests',()=>{const manifest=JSON.parse(readFileSync(new URL('../packages/proof/SOURCE_HASHES.json',import.meta.url)));for(const [name,hash]of Object.entries(manifest.files))assert.equal(createHash('sha256').update(readFileSync(new URL(`../packages/proof/lib/${name}`,import.meta.url))).digest('hex'),hash);});
test('telemetry never derives or exports run IDs and bounds explicit family labels',()=>{
 for(const family of [undefined,'cycle','a'.repeat(33),'bad-family']){
  const e={operation:'stop',runId:'sensitive_customer_reference',family,verdict:'stopped',duration_ms:1};let point;
  record({TELEMETRY:{writeDataPoint(p){point=p;}}},e);
  assert.equal(point.blobs[2],family==='cycle'?'cycle':'unknown');
  assert.ok(!JSON.stringify([point,toOTel(e)]).includes(e.runId));
 }
});
