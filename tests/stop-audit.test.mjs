import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const dir=mkdtempSync(join(tmpdir(),'seams-audit-'));
function validate(name,data){const file=join(dir,'input.json');writeFileSync(file,JSON.stringify(data));return spawnSync(process.execPath,[`skills/stop-audit/${name}.cjs`,file],{encoding:'utf8'}).status;}
test('findings require evidence and state-specific witnesses',()=>{
 assert.equal(validate('validate-findings',[{fingerprint:'f1',surface:'alarm',verdict:'confirmed',title:'Alarm survives',evidence:['trace'],witness:'runtime',fix:'delete alarm'}]),0);
 assert.equal(validate('validate-findings',[{fingerprint:'f1',surface:'alarm',verdict:'confirmed',title:'Alarm survives',evidence:['trace']}]),1);
 assert.equal(validate('validate-findings',[{fingerprint:'f1',surface:'alarm',verdict:'needs_validation',title:'Unknown',evidence:['trace'],blocker:'runtime missing'}]),0);
});
test('coverage cannot claim unproved surfaces',()=>{
 const row={id:'workflow',start:'POST /runs',stop:'POST /runs/:id/stop',fence:'D1',cancel:'terminate',witness:'Workflow status',status:'covered'};
 assert.equal(validate('validate-coverage-ledger',[{...row,proof:'runs/proof.jsonl'}]),0);
 assert.equal(validate('validate-coverage-ledger',[row]),1);
});
process.on('exit',()=>rmSync(dir,{recursive:true,force:true}));
