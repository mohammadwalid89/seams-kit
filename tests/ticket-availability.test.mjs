import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

test('public first availability read cannot replace a newer event publication',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'seams-availability-race-'));
 try {
  const output=join(dir,'availability.mjs');
  await build({entryPoints:['examples/ticket-holds/src/availability.ts'],outfile:output,bundle:true,platform:'node',format:'esm'});
  const {serveAvailability,publishAvailability}=await import(pathToFileURL(output));
  let row=null,firstRead=true,operatorRevision;
  const env={RESOURCE:{idFromName:id=>id,get:()=>({snapshot:async()=>({capacity:50,available:50,held:0,sold:0})})},DB:{prepare(sql){let args=[];return {
   bind(...values){args=values;return this;},async run(){return {meta:{changes:0}};},
   async all(){return {results:sql.includes('SELECT id FROM events')?[{id:'event'}]:[]};},
   async first(){
    if(sql.includes('SELECT revision FROM seams_publication')&&firstRead){firstRead=false;operatorRevision=(await publishAvailability(env,'operator')).revision;return null;}
    if(sql.includes('SELECT')&&sql.includes('seams_publication'))return row;
    return null;
   },get sql(){return sql;},get args(){return args;}
  };},async batch(statements){
   const statement=statements[0];
   if(statement.sql.includes('OR IGNORE')&&row)return [{meta:{changes:0}}];
   row={revision:statement.args[0],document:statement.args[1],html:statement.args[2],md:statement.args[3],json:statement.args[4]};
   return [{meta:{changes:1}}];
  }}};
  const response=await serveAvailability(env,new Request('https://example.test/availability'));
  assert.equal(response.status,200);
  assert.equal(row.revision,operatorRevision);
  assert.equal(response.headers.get('x-revision'),operatorRevision);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
