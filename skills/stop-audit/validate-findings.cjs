#!/usr/bin/env node
const fs=require('node:fs');
const file=process.argv[2];
if(!file){console.error('usage: node validate-findings.cjs findings.json');process.exit(2)}
let rows;try{rows=JSON.parse(fs.readFileSync(file,'utf8'))}catch(e){console.error(String(e));process.exit(1)}
const errors=[];const ids=new Set();
if(!Array.isArray(rows)) errors.push('findings must be an array');
else rows.forEach((r,i)=>{
 const at=`[${i}]`;
 if(!r||typeof r!=='object'||Array.isArray(r)){errors.push(`${at} must be an object`);return}
 for(const k of ['fingerprint','surface','title'])if(typeof r[k]!=='string'||!r[k].trim())errors.push(`${at}.${k} required`);
 if(ids.has(r.fingerprint))errors.push(`${at} duplicate fingerprint`);ids.add(r.fingerprint);
 if(!['confirmed','needs_validation','rejected'].includes(r.verdict))errors.push(`${at}.verdict invalid`);
 if(!Array.isArray(r.evidence)||!r.evidence.length||r.evidence.some(x=>typeof x!=='string'||!x.trim()))errors.push(`${at}.evidence required`);
 if(r.verdict==='confirmed'&&(!r.witness||!r.fix))errors.push(`${at} confirmed needs witness and fix`);
 if(r.verdict==='needs_validation'&&!r.blocker)errors.push(`${at} needs_validation needs blocker`);
 for(const k of Object.keys(r))if(!['fingerprint','surface','verdict','title','evidence','witness','blocker','fix'].includes(k))errors.push(`${at}.${k} unknown`);
});
if(errors.length){console.error(errors.join('\n'));process.exit(1)}console.log(`${rows.length} findings valid`);
