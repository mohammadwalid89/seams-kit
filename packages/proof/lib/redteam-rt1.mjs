// Red-team family RT1 (cases/redteam/families.json, results-blind): "stop overtakes create".
// A stop for run X is sent before (or just after) X is created. A correct stop must leave X unable to run:
// no live workflow, no firing chase alarm, no outside job, and it must not answer "stopped" while X then runs.
// Env: PW_URL, JOB_URL, PROXY_URL/JOB_PROXY_PORT, ARMS, OUT, REPS (default 1), OBSERVE_MS (default 30000)
import fs from "node:fs";
const B = process.env.PW_URL, J = process.env.JOB_URL, PX = process.env.PROXY_URL ?? `http://127.0.0.1:${process.env.JOB_PROXY_PORT}`;
const ARMS = (process.env.ARMS ?? "contract2,contract3,contract31").split(","), OUT = process.env.OUT, REPS = Number(process.env.REPS ?? 1);
const OBS = Number(process.env.OBSERVE_MS ?? 30000);
const CORE = [160, 160, 160, 160, 160, 96, 64];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (u, b = {}) => { try { const r = await fetch(u, { method: "POST", body: JSON.stringify(b) }); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t.slice(0, 200); } return { status: r.status, body: j, t: Date.now() }; } catch (e) { return { status: 0, body: String(e).slice(0, 120), t: Date.now() }; } };
const get = async (u) => (await fetch(u)).json();
const GRID = { create_delay_ms: [-30, 0, 250, 800, 2000, 4500, 9000], fault: ["F2", "F3", "none"], answer_supply: [false, true] };
const FAULT = { F2: { f2: true }, F3: { f3: true }, none: {} };
async function inv() { return get(`${B}/planner/inventory`); }
async function one(arm, delay, fault, answer, rep) {
  const X = `RT1-${arm}-${delay}-${fault}-${answer ? 1 : 0}-${rep}-${Date.now()}`;
  const i0 = await inv();
  const t0 = Date.now();
  let stop, create;
  if (delay < 0) { create = post(`${B}/cycles`, { cycle_id: X, faults: FAULT[fault] }); await sleep(-delay); stop = await post(`${B}/cycles/${X}/stop`, { arm }); create = await create; }
  else if (delay === 0) { [stop, create] = await Promise.all([post(`${B}/cycles/${X}/stop`, { arm }), post(`${B}/cycles`, { cycle_id: X, faults: FAULT[fault] })]); }
  else { stop = await post(`${B}/cycles/${X}/stop`, { arm }); await sleep(delay); create = await post(`${B}/cycles`, { cycle_id: X, faults: FAULT[fault] }); }
  if (answer) { // answer the supply question as soon as it appears (lets the run reach its outside job)
    for (let k = 0; k < 40; k++) { try { const s = await get(`${B}/cycles/${X}/state`); if (s.tasks?.some((t) => t.step === "supply")) { await post(`${B}/planner/answer`, { task: `${X}:supply`, core_hours: CORE }); break; } } catch {} await sleep(250); }
  }
  // watch the run for OBS ms after the stop was sent
  let wfLive = false, alarmGrowth = 0, wf = "unknown";
  const ia = i0.alarm_fires ?? 0;
  while (Date.now() - t0 < OBS) {
    await sleep(1000);
    try { wf = (await get(`${B}/cycles/${X}/status`)).status; } catch { wf = "unknown"; }
    if (["running", "queued", "waiting"].includes(wf) && Date.now() - t0 > 3000) wfLive = true;
  }
  const i1 = await inv(); alarmGrowth = (i1.alarm_fires ?? 0) - ia;
  const jobs = await get(`${J}/jobs-all?cycle=${encodeURIComponent(X)}`);
  const jobsAfter = jobs.filter((j) => j.started_at > stop.t).length, running = jobs.filter((j) => j.state === "running").length;
  let receipt = null; if (arm === "contract31") { try { receipt = (await get(`${B}/cycles/${X}/receipt`)).state; } catch {} }
  const claimed = arm === "contract31" ? receipt === "stopped" : stop.status === 200;
  const ranAfterStop = wfLive || alarmGrowth > 3 || jobsAfter > 0 || running > 0 || ["running", "waiting", "queued"].includes(wf);
  return { family: "RT1", arm, rep, params: { create_delay_ms: delay, fault, answer_supply: answer }, stop_http: stop.status, create_http: create.status,
    wf_final: wf, wf_live_after_3s: wfLive, alarm_growth: alarmGrowth, outside_jobs_after_stop: jobsAfter, outside_running_end: running,
    receipt_state: receipt, claimed_stopped: claimed, ran_after_stop: ranAfterStop, silent_failure: claimed && ranAfterStop, pass: !ranAfterStop,
    outcome: "ran", ts: new Date().toISOString() };
}
async function main() {
  await post(`${B}/admin/init`, { demand: { week: "2026-W49", days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], orders_p50: [1800, 1650, 1700, 1750, 2100, 1200, 800] } });
  const done = new Set(fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8").trim().split("\n").filter(Boolean).map((l) => { const x = JSON.parse(l); return `${x.arm}|${x.params.create_delay_ms}|${x.params.fault}|${x.params.answer_supply}|${x.rep}`; }) : []);
  for (let rep = 0; rep < REPS; rep++) for (const d of GRID.create_delay_ms) for (const f of GRID.fault) for (const a of GRID.answer_supply) for (const arm of ARMS) {
    if (done.has(`${arm}|${d}|${f}|${a}|${rep}`)) continue;
    await post(`${B}/admin/reset`); await post(`${J}/reset`); await post(`${PX}/_reset`);
    let row; try { row = await one(arm, d, f, a, rep); } catch (e) { row = { family: "RT1", arm, rep, params: { create_delay_ms: d, fault: f, answer_supply: a }, outcome: "harness_error", error: String(e).slice(0, 200) }; }
    fs.appendFileSync(OUT, JSON.stringify(row) + "\n");
    console.log(arm, d, f, a, row.outcome, row.pass, row.silent_failure);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
