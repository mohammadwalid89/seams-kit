import http from 'node:http';
import {bridgeTarget} from './hosted-job-url.mjs';

const origin=process.env.HOSTED_JOB_ORIGIN;
const allowedOrigins=new Set(['https://pw-v1-jobs.mohammad-walid.workers.dev','https://seams-release-jobs.mohammad-walid.workers.dev']);
const token=process.env.LAB_TOKEN;
const port=Number(process.env.BRIDGE_PORT??'8800');
if(!origin||!token||!Number.isInteger(port)||port<1||port>65535)throw Error('HOSTED_JOB_ORIGIN, LAB_TOKEN and valid BRIDGE_PORT required');
if(!allowedOrigins.has(origin))throw Error('HOSTED_JOB_ORIGIN is not a configured independent ledger');

http.createServer(async(req,res)=>{
 try{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const headers=new Headers();
  for(const [key,value] of Object.entries(req.headers))if(value && !['host','content-length','authorization'].includes(key))headers.set(key,Array.isArray(value)?value.join(','):value);
  headers.set('authorization',`Bearer ${token}`);
  const url=bridgeTarget(req.url??'/',origin);
  const remote=await fetch(url,{method:req.method,headers,body:['GET','HEAD'].includes(req.method??'')?undefined:Buffer.concat(chunks),signal:AbortSignal.timeout(30000)});
  // Fetch decodes compressed responses. Forwarding the origin's encoded length or
  // encoding header with the decoded bytes makes downstream clients lose framing.
  const responseHeaders=Object.fromEntries(remote.headers);
  for(const name of ['content-length','content-encoding','transfer-encoding','connection','keep-alive']) delete responseHeaders[name];
  const responseBody=Buffer.from(await remote.arrayBuffer());
  res.writeHead(remote.status,responseHeaders);res.end(responseBody);
 }catch(error){res.writeHead(502);res.end('Hosted job bridge unavailable');}
}).listen(port,'127.0.0.1',()=>console.log(`job bridge on ${port}`));
