#!/usr/bin/env node
const fs=require('node:fs');
const file=process.argv[2];
if(!file){console.error('usage: node validate-coverage-ledger.cjs coverage-ledger.json');process.exit(2)}
let rows;try{rows=JSON.parse(fs.readFileSync(file,'utf8'))}catch(e){console.error(String(e));process.exit(1)}
const errors=[];const ids=new Set();
if(!Array.isArray(rows))errors.push('ledger must be an array');
else rows.forEach((r,i)=>{
 if(!r||typeof r!=='object'||Array.isArray(r)){errors.push(`[${i}] must be an object`);return}
 for(const k of ['id','start','stop','fence','cancel','witness','status'])if(typeof r[k]!=='string'||!r[k].trim())errors.push(`[${i}].${k} required`);
 if(ids.has(r.id))errors.push(`[${i}] duplicate id`);ids.add(r.id);
 if(!['covered','candidate','inconclusive'].includes(r.status))errors.push(`[${i}].status invalid`);
 if(r.status==='covered'&&!r.proof)errors.push(`[${i}] covered needs proof path`);
});
if(errors.length){console.error(errors.join('\n'));process.exit(1)}console.log(`${rows.length} surfaces valid`);
