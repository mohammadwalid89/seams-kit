import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

test('public first-read initialization cannot replace an operator menu published during the read',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'seams-menu-race-'));
 try {
  const output=join(dir,'menu.mjs');
  await build({entryPoints:['examples/restaurant-order-lane/src/menu.ts'],outfile:output,bundle:true,platform:'node',format:'esm'});
  const {currentMenu,publishMenu}=await import(pathToFileURL(output));
  let row=null,firstRead=true;
  const env={DB:{prepare(sql){let args=[];return {
   bind(...values){args=values;return this;},
   async run(){return {meta:{changes:0}};},
   async first(){
    if(sql.includes('SELECT revision,json FROM seams_publication')){
     if(firstRead){firstRead=false;await publishMenu(env,[{sku:'water',price:777,available:true}]);return null;}
     return row;
    }
    if(sql.includes('SELECT revision FROM seams_publication'))return row;
    return null;
   },
   get sql(){return sql;},get args(){return args;}
  };},async batch(statements){
   const statement=statements[0];
   if(statement.sql.includes('OR IGNORE')&&row)return [{meta:{changes:0}}];
   row={revision:statement.args[0],json:statement.args[1]};
   return [{meta:{changes:1}}];
  }}};
  const menu=await currentMenu(env);
  assert.equal(menu.claims.find(c=>c.key==='water/price').value,777);
  assert.equal(JSON.parse(row.json).claims.find(c=>c.key==='water/price').value,777);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
