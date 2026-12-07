// Cost / latency bench for the stop arms and the two publish modes. No faults, local workerd.
// Stop: per arm, N cycles with 2 running outside jobs (F3 start); measures the stop's reply time and how many
// requests it sends to the outside job server (fault-proxy counter, which only the worker goes through).
// Publish: N publishes on this worker (its PUBLISH_MODE), reply time of POST /cycles/:id/publish.
// Env: PW_URL, JOB_URL, JOB_PROXY_PORT, N (default 40), ARMS, OUT, WHAT (stop,publish)
import fs from "node:fs";
const B = process.env.PW_URL, J = process.env.JOB_URL, PX = `http://127.0.0.1:${process.env.JOB_PROXY_PORT}`;
const N = Number(process.env.N ?? 40), OUT = process.env.OUT, WHAT = (process.env.WHAT ?? "stop,publish").split(",");
const ARMS = (process.env.ARMS ?? "naive,native,contract,contract2").split(",");
const CORE = [160, 160, 160, 160, 160, 96, 64];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (u, b = {}) => { const r = await fetch(u, { method: "POST", body: JSON.stringify(b) }); await r.text(); return r.status; };
const get = async (u) => (await fetch(u)).json();
async function waitFor(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch {} await sleep(150); } return false; }
const proxied = async () => (await get(`${PX}/_stats`)).proxied;
const log = (o) => fs.appendFileSync(OUT, JSON.stringify({ ...o, ts: new Date().toISOString() }) + "\n");
async function reset() { await post(`${B}/admin/reset`); await post(`${J}/reset`); await post(`${PX}/_reset`); }
async function main() {
  await post(`${B}/admin/init`, { demand: { week: "2026-W49", days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], orders_p50: [1800, 1650, 1700, 1750, 2100, 1200, 800] } });
  if (WHAT.includes("stop")) for (let i = 0; i < N; i++) for (const arm of ARMS) {
    await reset();
    const cycle = `B-${arm}-${i}-${Date.now()}`;
    await post(`${B}/cycles`, { cycle_id: cycle, faults: { f3: true } });
    await waitFor(async () => (await get(`${B}/cycles/${cycle}/state`)).tasks.some((t) => t.step === "supply"));
    await post(`${B}/planner/answer`, { task: `${cycle}:supply`, core_hours: CORE });
    await waitFor(async () => (await get(`${J}/running?cycle=${encodeURIComponent(cycle)}`)).length >= 2);
    await sleep(300);
    const p0 = await proxied(), t0 = performance.now();
    const st = await post(`${B}/cycles/${cycle}/stop`, { arm });
    const ms = performance.now() - t0, calls = (await proxied()) - p0;
    await sleep(2500);
    const left = (await get(`${J}/running?cycle=${encodeURIComponent(cycle)}`)).length;
    log({ kind: "stop", arm, i, status: st, stop_ms: Math.round(ms), job_server_calls: calls, jobs_left: left });
    console.log("stop", arm, i, Math.round(ms), calls, left);
  }
  if (WHAT.includes("publish")) for (let i = 0; i < N; i++) {
    await reset();
    const cycle = `P-${i}-${Date.now()}`;
    await post(`${B}/cycles`, { cycle_id: cycle, faults: {} });
    await waitFor(async () => (await get(`${B}/cycles/${cycle}/state`)).tasks.some((t) => t.step === "supply"));
    await post(`${B}/planner/answer`, { task: `${cycle}:supply`, core_hours: CORE });
    await waitFor(async () => (await get(`${B}/cycles/${cycle}/state`)).tasks.some((t) => t.step === "reconcile" && t.status === "closed"), 20000);
    const t0 = performance.now(); const st = await post(`${B}/cycles/${cycle}/publish`); const ms = performance.now() - t0;
    log({ kind: "publish", mode: process.env.PUBLISH_MODE || "v1", i, status: st, publish_ms: Math.round(ms) });
    console.log("publish", i, Math.round(ms));
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
