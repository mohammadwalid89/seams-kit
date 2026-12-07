// Local fault wrapper. The frozen proxy remains an unmodified child process.
import http from 'node:http';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const port=Number(process.env.PROXY_PORT??8791);
const probe=net.createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));
const innerPort=probe.address().port;await new Promise(r=>probe.close(r));
const child=spawn(process.execPath,[fileURLToPath(new URL('../../packages/proof/lib/faultproxy.mjs',import.meta.url))],{env:{...process.env,PROXY_PORT:String(innerPort)},stdio:['ignore','inherit','inherit']});
const inner=`http://127.0.0.1:${innerPort}`;
let fault={},forged=0,dripped=0;
for(let n=0;;n++){try{await fetch(inner+'/_stats');break;}catch(e){if(n>100)throw e;await new Promise(r=>setTimeout(r,30));}}
const drips=new Set();
const server=http.createServer(async(req,res)=>{
 try{
  let body='';for await(const chunk of req)body+=chunk;
  if(req.url==='/_faults'&&req.method==='POST')fault=JSON.parse(body||'{}');
  if(req.url==='/_reset'&&req.method==='POST'){fault={};for(const end of drips)end();}
  if(req.url==='/_stats'){
   const stats=await(await fetch(inner+'/_stats')).json();res.setHeader('content-type','application/json');return res.end(JSON.stringify({...stats,forged,dripped}));
  }
  const applies=(!fault.match||req.url.includes(fault.match))&&req.method==='POST'&&/^\/cycles\/[^/]+\/cancel$/.test(req.url);
  if(applies&&fault.forge_cancel_ack){forged++;res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({ok:true,fenced:true,cancelled:[],running:[]}));}
  const drip=applies&&fault.slow_drip;
  const headers={'content-type':'application/json'};for(const key of ['x-ts','x-nonce','x-sig'])if(req.headers[key])headers[key]=req.headers[key];
  const up=http.request(inner+req.url,{method:req.method,headers},ur=>{
   let out='';ur.on('data',c=>out+=c);ur.on('end',()=>{
    res.writeHead(ur.statusCode,{'content-type':'application/json'});
    if(!drip)return res.end(out);
    dripped++;let offset=0;res.flushHeaders();
    const end=()=>{clearInterval(timer);drips.delete(end);if(!res.destroyed)res.end(out.slice(offset));};
    const timer=setInterval(()=>{if(offset<out.length)res.write(out[offset++]);else end();},Number(fault.drip_ms??500));
    drips.add(end);res.on('close',()=>{clearInterval(timer);drips.delete(end);});
   });
  });
  up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end('{}');});
  res.on('close',()=>up.destroy());up.end(body);
 }catch{res.writeHead(400);res.end('{}');}
});
server.listen(port,'127.0.0.1',()=>console.log(`wrapper proxy on ${port}`));
let closing=false;
function close(){if(closing)return;closing=true;for(const end of drips)end();child.kill('SIGTERM');server.close();setTimeout(()=>process.exit(0),500).unref();}
process.on('SIGINT',close);process.on('SIGTERM',close);
child.on('exit',()=>{if(!closing){server.close();process.exitCode=1;}});
