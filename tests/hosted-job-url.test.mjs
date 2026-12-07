import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bridgeTarget} from '../scripts/hosted-job-url.mjs';

test('bridge binds the outbound target to its approved origin',()=>{
 const origin='https://seams-release-jobs.mohammad-walid.workers.dev';
 assert.equal(bridgeTarget('/jobs-all?cycle=abc',origin).href,origin+'/direct/jobs-all?cycle=abc');
 for(const input of ['//attacker.example/path','/\\attacker.example/path','https://attacker.example/path'])
   assert.throws(()=>bridgeTarget(input,origin));
});
