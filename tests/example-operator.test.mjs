import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

test('example operator actions fail closed without a token outside test mode',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'seams-example-operator-'));
 try {
  const output=join(dir,'operator.mjs');
  await build({entryPoints:['examples/_shared/operator.ts'],outfile:output,bundle:true,platform:'node',format:'esm'});
  const {operator}=await import(pathToFileURL(output));
  const plain=new Request('https://example.test/events/event/init');
  const signed=new Request(plain,{headers:{'x-admin-token':'secret'}});
  assert.equal(operator(plain,{}),false);
  assert.equal(operator(plain,{ADMIN_TOKEN:'secret'}),false);
  assert.equal(operator(signed,{ADMIN_TOKEN:'secret'}),true);
  assert.equal(operator(plain,{TEST_HOOKS:'1'}),true);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
