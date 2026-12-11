// Model-side wrapper in front of the mock model (forge-proxy style: the frozen fault proxy stays
// an unmodified child process). Why a wrapper: the frozen packages/proof/lib/faultproxy.mjs reads
// the whole upstream body before replying and does not close the upstream request when its client
// disconnects, so a token stream cannot pass through it chunk by chunk and an abort could never
// reach the model. Here:
//   POST /v1/stream  piped chunk by chunk; a client disconnect closes the upstream request.
//   everything else  (/_faults, /_reset, /_stats, /v1/log) through the frozen fault proxy.
// The frozen fault-proxy child is idle in every recorded run: the runner reads /v1/log from the model
// directly and never sets faults on this side (the q-effect-* cases set faults on the ledger-side
// proxy, a separate process). It is kept so the stack is the same one every result set ran on.
// Usage: PROXY_PORT=8793 UPSTREAM=http://127.0.0.1:8794 node stream-proxy.mjs
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const port = Number(process.env.PROXY_PORT ?? 8793), up = new URL(process.env.UPSTREAM ?? 'http://127.0.0.1:8794');
const probe = net.createServer(); await new Promise(r => probe.listen(0, '127.0.0.1', r));
const innerPort = probe.address().port; await new Promise(r => probe.close(r));
const child = spawn(process.execPath, [fileURLToPath(new URL('../../../packages/proof/lib/faultproxy.mjs', import.meta.url))], { env: { ...process.env, PROXY_PORT: String(innerPort) }, stdio: ['ignore', 'inherit', 'inherit'] });
for (let n = 0; ; n++) { try { await fetch(`http://127.0.0.1:${innerPort}/_stats`); break; } catch (e) { if (n > 100) throw e; await new Promise(r => setTimeout(r, 30)); } }
let streams = 0, closedByClient = 0;
const server = http.createServer((req, res) => {
  if (req.url === '/_stream_stats') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ streams, closedByClient })); }
  const streaming = req.url.startsWith('/v1/stream');
  const target = streaming ? { host: up.hostname, port: up.port } : { host: '127.0.0.1', port: innerPort };
  if (streaming) streams++;
  const u = http.request({ ...target, path: req.url, method: req.method, headers: { 'content-type': req.headers['content-type'] ?? 'application/json' } }, ur => {
    res.writeHead(ur.statusCode, { 'content-type': ur.headers['content-type'] ?? 'application/json' });
    ur.pipe(res);
  });
  u.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
  res.on('close', () => { if (!res.writableFinished) { if (streaming) closedByClient++; u.destroy(); } });
  req.pipe(u);
});
server.listen(port, '127.0.0.1', () => console.log(`stream proxy on ${port} -> ${up.href} (control via frozen faultproxy ${innerPort})`));
const close = () => { child.kill('SIGTERM'); server.close(); setTimeout(() => process.exit(0), 300).unref(); };
process.on('SIGINT', close); process.on('SIGTERM', close);
child.on('exit', () => { server.close(); process.exitCode = 1; });
