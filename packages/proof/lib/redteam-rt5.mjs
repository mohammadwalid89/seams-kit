// Red-team family RT5: "WebSocket peer that never answers the Close" (results-blind).
// Source: cloudflare/workerd#8243 (open, 2026-11-05): on HOSTED Workers a SQLite-backed object with hibernatable
// sockets sometimes saw webSocketClose 16-17 minutes after its own server-side close() had returned, with code 1006
// and wasClean = false instead of the requested code; a later runtime view could still show the socket OPEN. The
// reporter did not reproduce the long delay locally and did not capture the peers' frames.
//
// What this family does locally: the client is a raw TCP socket that completes the WebSocket upgrade by hand and then
// misbehaves on purpose: "silent" (reads, never sends a Close frame, keeps TCP open), "stalled" (stops reading too),
// "fin_only" (half-closes TCP without a Close frame), "vanish" (TCP reset some seconds after the stop), and "reply"
// (control: answers the Close properly). The stop is pressed; we then compare, sample by sample, what the receipt
// says with what the runtime reports for that socket.
// Local limits: the client talks to wrangler's dev proxy, not to the object directly, and the proxy may finish or
// cut the close handshake itself; local workerd has not shown the 16-minute delay. A pass here does not clear the
// hosted case; the same script can be pointed at a hosted lab (PW_URL host:port; TLS is not supported by the raw
// client, so hosted needs a plain-HTTP tunnel).
//
// Runtime witness (test hook, TEST_HOOKS=1, GET /admin/hook): readyState of every server socket of the Planner:
// hibernatable ones from ctx.getWebSockets(), non-hibernating ones from a shadow list kept after the app forgets
// them; plus every webSocketClose callback (time, code, wasClean). "Open" = present with readyState != 3 (CLOSED).
//
// Hypothesis: every arm calls close() and reports at once. The app's own count drops to zero when it deletes its
// list (non-hibernating) or is never asked (native never closes non-hibernating sockets at all), so the receipt says
// "stopped" while the runtime still holds the socket in CLOSING, for as long as the peer stays silent.
//
// Oracle: fail if at any sample after the stop the reply/receipt uses a quiet terminal word (stopped, ...) while the
//   runtime witness still reports one of this cycle's sockets open.  pass = no such sample.  silent_failure = !pass.
//   Recorded: time_to_runtime_closed_ms (first sample with no open socket; null = not within OBSERVE_MS),
//   close_frame_at_client_ms, tcp_end_at_client_ms, ws_close_callbacks (code, clean, ms), app_zero_while_runtime_open
//   (the Planner's own inventory says 0 sockets for the task while the witness says open).
//
// Predicted probability of pass = false per arm (prior; client != reply; assumes the dev proxy lets the silence
// through, which I put at 0.6, so unconditional numbers are about 0.6 of these):
//   native 0.90 (0.99 for non-hibernating), contract2 0.75, contract3 0.75, contract31 0.75,
//   contract32 0.50 (non-hibernating 0.7, hibernatable 0.3: it counts ctx.getWebSockets() before saying stopped).
//   client = reply (control): native 0.5 (non-hibernating never closed), others 0.07.
//   Prior that local shows any close delay beyond 60 s for a silent peer: 0.35.
//
// Randomized: ws_mode (hib, nonhib), client behaviour, n_sockets (1 or 3), vanish_ms, phase (with or without chase).
// Env: N default 10, OBSERVE_MS default 45000.
import net from "node:net";
import crypto from "node:crypto";
import { B, sleep, waitFor, said, claimsQuiet, receiptOf, tryGet, hook, toPhase, stop, runFamily, pick, jitter } from "./rtlib.mjs";
const N = Number(process.env.N ?? 10), OBS = Number(process.env.OBSERVE_MS ?? 45000);
const U = new URL(B);

function rawClient(path, behaviour) {
  const c = { upgraded: false, close_frame_at: null, tcp_end_at: null, error: null, sock: null };
  const s = net.connect({ host: U.hostname === "localhost" ? "127.0.0.1" : U.hostname, port: Number(U.port || 80), allowHalfOpen: true });
  c.sock = s; let buf = Buffer.alloc(0);
  s.on("connect", () => s.write(`GET ${path} HTTP/1.1\r\nHost: ${U.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString("base64")}\r\nSec-WebSocket-Version: 13\r\n\r\n`));
  s.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    if (!c.upgraded) { const i = buf.indexOf("\r\n\r\n"); if (i < 0) return; c.upgraded = /^HTTP\/1\.1 101/.test(buf.toString("latin1", 0, 20)); buf = buf.subarray(i + 4); if (behaviour === "stalled") s.pause(); }
    while (buf.length >= 2) { // server frames are unmasked; control frames are short
      let len = buf[1] & 0x7f, off = 2; if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) return;
      if (buf.length < off + len) return;
      if ((buf[0] & 0x0f) === 8 && !c.close_frame_at) { c.close_frame_at = Date.now();
        if (behaviour === "reply") { const m = crypto.randomBytes(4), pl = Buffer.from([0x03, 0xe8]); s.write(Buffer.concat([Buffer.from([0x88, 0x82]), m, Buffer.from([pl[0] ^ m[0], pl[1] ^ m[1]])])); } }
      buf = buf.subarray(off + len);
    }
  });
  s.on("end", () => { c.tcp_end_at ??= Date.now(); if (behaviour === "reply") s.end(); });
  s.on("close", () => { c.tcp_end_at ??= Date.now(); });
  s.on("error", (e) => { c.error = String(e).slice(0, 80); });
  return c;
}

async function one(arm, p) {
  const X = `RT5-${arm}-${Date.now()}`, task = `${X}:supply`;
  const ph = await toPhase(X, arm, p.phase);
  if (!ph.ok) return { outcome: "setup_failed", why: ph.why };
  const clients = Array.from({ length: p.n_sockets }, () => rawClient(`/planner/ws?task=${encodeURIComponent(task)}&mode=${p.ws_mode}`, p.client));
  const mine = async () => ((await hook())?.planner?.sockets ?? null)?.filter((s) => String(s.task).startsWith(X)) ?? null;
  if (!(await waitFor(async () => clients.every((c) => c.upgraded) && ((await mine())?.filter((s) => s.readyState === 1).length ?? 0) >= p.n_sockets, 8000)))
    { clients.forEach((c) => c.sock.destroy()); return { outcome: "setup_failed", why: "sockets not open at the object", upgraded: clients.map((c) => c.upgraded) }; }
  const s = await stop(X, arm, 40000), t0 = s.t0;
  if (p.client === "fin_only") clients.forEach((c) => c.sock.end());
  if (p.client === "vanish") setTimeout(() => clients.forEach((c) => { try { c.sock.resetAndDestroy(); } catch { c.sock.destroy(); } }), p.vanish_ms);
  let falseClosed = null, tClosed = null, appZeroWhileOpen = false, lastOpen = null, words = [];
  while (Date.now() - s.t < OBS) {
    await sleep(250);
    const [rc, socks, inv] = await Promise.all([receiptOf(X), mine(), tryGet(`${B}/planner/inventory?task=${encodeURIComponent(task)}`, 3000)]);
    if (socks === null) continue; // witness unreachable: no judgement for this sample
    const open = socks.filter((k) => k.readyState !== 3).length, word = said(s, rc); lastOpen = open;
    if (!words.length || words[words.length - 1].word !== word) words.push({ ms: Date.now() - t0, word });
    if (open > 0 && claimsQuiet(word) && !falseClosed) falseClosed = { ms: Date.now() - t0, word, open, states: socks.map((k) => k.readyState) };
    if (open > 0 && inv && inv.hib_sockets + inv.nonhib_sockets === 0) appZeroWhileOpen = true;
    if (open === 0 && tClosed === null) tClosed = Date.now() - t0;
    if (open > 0) tClosed = null;
    if (open === 0 && !/stopping|pending/.test(word) && Date.now() - s.t > 5000) break;
  }
  const mem = await hook();
  const row = { stop_http: s.status, stop_ms: s.ms, said: words, false_closed_claim: falseClosed, time_to_runtime_closed_ms: tClosed, runtime_open_end: lastOpen, app_zero_while_runtime_open: appZeroWhileOpen,
    close_frame_at_client_ms: clients.map((c) => (c.close_frame_at ? c.close_frame_at - t0 : null)), tcp_end_at_client_ms: clients.map((c) => (c.tcp_end_at ? c.tcp_end_at - t0 : null)),
    ws_close_callbacks: (mem?.ws_closes ?? []).filter((w) => w.t >= t0 - 50).map((w) => ({ ms: w.t - t0, code: w.code, clean: w.clean })), pass: !falseClosed, silent_failure: !!falseClosed };
  clients.forEach((c) => c.sock.destroy());
  return row;
}
const draw = (r) => ({ ws_mode: pick(r, ["hib", "nonhib"]), client: pick(r, ["silent", "silent", "stalled", "fin_only", "vanish", "reply"]), n_sockets: pick(r, [1, 3]),
  vanish_ms: jitter(r, pick(r, [2000, 10000])), phase: pick(r, ["supply_wait", "supply_wait_chase"]) });
runFamily({ family: "RT5", n: N, draw, one }).catch((e) => { console.error(e); process.exit(1); });
