import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
// Execute the template's actual SQL against SQLite, including transaction rollback
// and changes(), rather than mocking the D1 generation decision.
const source=readFileSync(new URL('../templates/stoppable-agent/src/generations.ts',import.meta.url),'utf8');
const {createStatements}=await import('data:text/javascript;base64,'+Buffer.from(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext}}).outputText).toString('base64'));
function fixture() {
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE seams_runs(id TEXT PRIMARY KEY);
 CREATE TABLE seams_outside_generations(id TEXT PRIMARY KEY,gen INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE seams_outside_fences(id TEXT PRIMARY KEY);
 CREATE TABLE seams_blocks(id TEXT PRIMARY KEY,until INTEGER);
 CREATE TABLE seams_intents(id TEXT PRIMARY KEY,block_until INTEGER);
 CREATE TABLE seams_receipts(id TEXT PRIMARY KEY,body TEXT);`);
 const adapter={prepare:sql=>({bind:(...args)=>({sql,args})})};
 const create=(id,now=100,fail=false)=>{
  db.exec('BEGIN');
  try {
   const statements=createStatements(adapter,id,now);
   for(const {sql,args} of statements)db.prepare(sql).all(...args);
   if(fail)throw Error('interrupted');
   db.exec('COMMIT');
  } catch(e) {db.exec('ROLLBACK');throw e;}
 };
 const gen=id=>db.prepare('SELECT gen FROM seams_outside_generations WHERE id=?').get(id)?.gen;
 return {db,create,gen};
}
test('fresh and duplicate creation keep generation zero despite unrelated fences',()=>{
 const {db,create,gen}=fixture();db.exec("INSERT INTO seams_outside_fences VALUES('other')");
 create('x');assert.equal(gen('x'),0);create('x');assert.equal(gen('x'),0);
 db.close();
});
test('unblock and expired blocks increment only on successful registration',()=>{
 for(const expired of [false,true]) {
  const {db,create,gen}=fixture();
  db.exec("INSERT INTO seams_outside_generations VALUES('x',0); INSERT INTO seams_outside_fences VALUES('x'); INSERT INTO seams_blocks VALUES('x',200); INSERT INTO seams_intents VALUES('x',200); INSERT INTO seams_receipts VALUES('x','old receipt')");
  create('x');assert.equal(gen('x'),0);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM seams_runs').get().n,0);
  if(expired)create('x',201);
  else {db.exec("DELETE FROM seams_blocks; DELETE FROM seams_intents; DELETE FROM seams_receipts");create('x');}
  assert.equal(gen('x'),1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM seams_runs').get().n,1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM seams_receipts').get().n,0);
  create('x',300);assert.equal(gen('x'),1);
  db.close();
 }
});
test('successive unknown generations advance by one and preserve all old fences',()=>{
 const {db,create,gen}=fixture();
 for(let n=0;n<4;n++) {
  db.prepare('INSERT OR IGNORE INTO seams_outside_generations VALUES(?,0)').run('x');
  db.prepare('INSERT INTO seams_outside_fences VALUES(?)').run(n===0?'x':`x~${n}`);
  create('x');assert.equal(gen('x'),n+1);
  // Simulate loss of registration before the next unknown-ID stop, then unblock.
  db.exec('DELETE FROM seams_runs');
 }
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM seams_outside_fences').get().n,4);
 db.close();
});
test('registration and generation advancement roll back together',()=>{
 const {db,create,gen}=fixture();
 db.exec("INSERT INTO seams_outside_generations VALUES('x',0); INSERT INTO seams_outside_fences VALUES('x')");
 assert.throws(()=>create('x',100,true),/interrupted/);assert.equal(gen('x'),0);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM seams_runs').get().n,0);
 create('x');assert.equal(gen('x'),1);db.close();
});
