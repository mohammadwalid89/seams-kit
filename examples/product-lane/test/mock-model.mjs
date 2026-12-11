// Local mock model endpoint (no network, no keys). POST /v1/stream {run, tokens, tokenMs} answers
// with server-sent events, one token per tokenMs. Its own log is the model-side witness:
// when each token was written, and when the client closed the connection.
//   GET /v1/log?run=<id> -> {started_at, sent:[ms...], closed_at, ended_at}
// Usage: MODEL_PORT=8794 node mock-model.mjs
import http from 'node:http';
const PORT = Number(process.env.MODEL_PORT ?? 8794);
const log = new Map();
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/v1/log') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify(log.get(url.searchParams.get('run')) ?? null)); }
  if (url.pathname === '/_ready') return res.end('{}');
  if (url.pathname !== '/v1/stream' || req.method !== 'POST') { res.writeHead(404); return res.end('{}'); }
  let body = ''; for await (const c of req) body += c;
  const { run, tokens = 40, tokenMs = 150 } = JSON.parse(body || '{}');
  const entry = { started_at: Date.now(), sent: [], closed_at: null, ended_at: null };
  log.set(run, entry);
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  res.flushHeaders();
  let i = 0, timer;
  const tick = () => {
    if (res.destroyed || entry.closed_at) return;
    if (i >= tokens) { res.end('data: [DONE]\n\n'); entry.ended_at = Date.now(); return; }
    res.write(`data: ${JSON.stringify({ i, t: `tok${i} ` })}\n\n`);
    entry.sent.push(Date.now()); i++;
    timer = setTimeout(tick, tokenMs);
  };
  res.on('close', () => { clearTimeout(timer); if (!entry.ended_at) entry.closed_at = Date.now(); });
  timer = setTimeout(tick, tokenMs);
}).listen(PORT, '127.0.0.1', () => console.log(`mock model on ${PORT}`));
