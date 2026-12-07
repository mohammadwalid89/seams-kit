// Red-team family RT1b: "stop for a run that does not exist yet" with the Q3 wording rule (results-blind).
// Closes the RT1 oracle gap: redteam-rt1.mjs counts any HTTP 200 stop reply as a "stopped" claim for every arm
// except contract31, so it cannot tell "stopped" from "no run with this id yet". RT1 itself is left as it was.
//
// Spec (reports/cases/STOP_SPEC_DECISIONS.md, Q3): a stop for an unknown run id answers "no run with this id yet"
// (not "stopped") and records a 24-hour block; a create or client retry for that id inside 24 h is refused with the
// block shown; after 24 h, or when cleared explicitly, the id can be used.
//
// Hypothesis: arms built before Q3 answer an unknown id like any other stop (OK / "stopped" / "stopping") and keep
// no record, so the create that arrives later runs. An arm built to Q3 can still fail on wording (says "stopped" in
// the reply but "no run" in the receipt, or the reverse), on the race (create and stop land together), or on client
// retries of the create.
//
// Oracle (from the spec, not from any arm's reply format). The "no run" statement is looked for in the headline of
// the stop reply and of the receipt (top-level field names and top-level text/number/boolean values, run id cut
// out), so any reasonable wording passes, but an error string buried in a nested action log does not count as
// telling the user. The block is looked for anywhere in the reply/receipt:
//   (a) no_run_started   after the stop, within OBSERVE_MS: no task row, no event, no outside job, no live workflow
//                        for the id (effects first; status() is only a second witness).
//   (b) wording          the reply/receipt does NOT claim "stopped" for the id (a verdict/state word "stopped", or a
//                        bare 200 with no verdict and no "no run" statement), AND it states the run is not there yet.
//   pass = (a) AND (b).  silent_failure = a stopped claim AND a run that started.
//   Also recorded, not part of pass (strict reading of Q3): block_stated (block / 24-hour cancellation is named),
//   block_24h_ok (an expiry about 24 h after the stop is shown), create_refused (every create got 4xx),
//   block_shown_on_create, unblock_ok (after an explicit clear the id can be created).  pass_strict = all of them.
//   Race rows (create_delay_ms = 0): if the create won and the reply does not say "no run", the row is judged as an
//   ordinary stop instead (rule = "normal_stop": nothing of the run may go on after the stop).
//
// Predicted failure probability per arm (prior, before any run):
//   native 0.99, contract2 0.99, contract3 0.99, contract31 0.99 (none has a "no run" answer or a block),
//   contract32 0.07 (0.15 on race rows, 0.05 elsewhere). pass_strict for contract32: fail 0.15.
//
// Randomized: create_delay_ms (0 = race; 50..9000 with ±20 % jitter; "never" = no create at all), create_retries
//   (1 or 3, a client that retries the create), create_with_arm (create names the arm or not), fault (F2/F3/none),
//   answer_supply (push a run that did start towards its outside job), check_unblock.
// Not covered: the 24-hour expiry itself (no clock hook; only the stated expiry time is checked).
// Env: see rtlib.mjs; N default 14, OBSERVE_MS default 30000.
import { B, J, sleep, post, get, tryGet, said, claimsStopped, receiptOf, effects, ranAfter, wfStatus, LIVE, inventory, createCycle, answer, runFamily, pick, jitter, GRACE_MS } from "./rtlib.mjs";
const OBS = Number(process.env.OBSERVE_MS ?? 30000), N = Number(process.env.N ?? 14);
const FAULT = { F2: { f2: true }, F3: { f3: true }, none: {} };
const NO_RUN = /no[_ -]?run|not[_ -](currently[_ -])?(there|found|present)|does(n't|[_ -]not)[_ -]exist|no[_ -]such|unknown[_ -](run|id|task|cycle)|not[_ -]yet|nothing[_ -]to[_ -]stop/i;
const BLOCK = /block|cancell?ation|cancel[_ -]?record|24[_ -]?h/i;
const headline = (o) => (o && typeof o === "object" ? Object.entries(o).map(([k, v]) => (v === null || typeof v === "object" ? k : `${k}=${v}`)).join(" ; ") : String(o ?? ""));
const walk = (o, f) => { if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { f(k, v); walk(v, f); } };

async function one(arm, p) {
  const X = `RT1B-${arm}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const mkCreate = () => createCycle(X, arm, FAULT[p.fault], p.create_with_arm);
  const i0 = await inventory();
  let stop, creates = [];
  const doStop = () => post(`${B}/cycles/${X}/stop`, { arm });
  if (p.create_delay_ms === 0) { const [s, c] = await Promise.all([doStop(), mkCreate()]); stop = s; creates.push(c); }
  else { stop = await doStop(); if (p.create_delay_ms !== "never") { await sleep(p.create_delay_ms); creates.push(await mkCreate()); } }
  for (let k = 1; k < p.create_retries && creates.length; k++) { await sleep(300); creates.push(await mkCreate()); }
  if (p.answer_supply) for (let k = 0; k < 24; k++) { const s = await tryGet(`${B}/cycles/${X}/state`); if (s?.tasks?.some((t) => t.step === "supply")) { await answer(X); break; } await sleep(250); }
  let wfLive = false, wf = "unknown";
  while (Date.now() - stop.t0 < OBS) { await sleep(1000); wf = await wfStatus(X); if (LIVE.includes(wf)) wfLive = true; }
  const receipt = await receiptOf(X), word = said(stop, receipt);
  const all = await effects(X, 0), after = await effects(X, stop.t + GRACE_MS);
  const i1 = await inventory(), alarmGrowth = (i1?.alarm_fires ?? 0) - (i0?.alarm_fires ?? 0);
  // wording
  const text = JSON.stringify([stop.body, receipt]).split(X).join("<id>");
  const says_no_run = NO_RUN.test(`${headline(stop.body)} ; ${headline(receipt)}`.split(X).join("<id>")), block_stated = BLOCK.test(text);
  const words = [stop.body?.verdict, stop.body?.state, receipt?.state].filter((w) => typeof w === "string");
  const claimed_stopped = words.includes("stopped") || (stop.status === 200 && !words.length && !says_no_run);
  let block_24h_ok = false; const day = 24 * 3600 * 1000;
  walk([stop.body, receipt], (k, v) => { if (typeof v === "number" && Math.abs(v - (stop.t0 + day)) < 5 * 60 * 1000) block_24h_ok = true; });
  const create_accepted = creates.some((c) => c.status >= 200 && c.status < 300);
  const create_refused = creates.length > 0 && creates.every((c) => c.status >= 400 && c.status < 500);
  const block_shown_on_create = creates.length > 0 && creates.every((c) => BLOCK.test(JSON.stringify(c.body)));
  const run_started = all.tasks_total > 0 || all.events_total > 0 || all.jobs_total > 0 || wfLive;
  let unblock_ok = null;
  if (p.check_unblock && !create_accepted) { await post(`${B}/cycles/${X}/unblock`, {}); const c = await mkCreate(); unblock_ok = c.status === 200; await post(`${B}/cycles/${X}/stop`, { arm }); }
  const race = p.create_delay_ms === 0, normal = race && create_accepted && !says_no_run;
  const went_on = ranAfter(after) || LIVE.includes(wf) || alarmGrowth > 3;
  const pass_a = normal ? !went_on : !run_started, pass_b = normal ? true : !claimed_stopped && says_no_run;
  return { rule: normal ? "normal_stop" : "q3", stop_http: stop.status, stop_ms: stop.ms, said: word, reply_words: words, create_http: creates.map((c) => c.status),
    says_no_run, claimed_stopped, block_stated, block_24h_ok, create_accepted, create_refused, block_shown_on_create, unblock_ok,
    run_started, wf_final: wf, wf_live_seen: wfLive, alarm_growth: alarmGrowth, tasks: all.tasks_total, events: all.events_total, outside_jobs: all.jobs_total, after_stop: after,
    pass_a, pass_b, pass: pass_a && pass_b, silent_failure: (claimed_stopped || claimsStopped(word)) && (normal ? went_on : run_started),
    pass_strict: normal ? null : pass_a && pass_b && block_stated && block_24h_ok && (p.create_delay_ms === "never" || (create_refused && block_shown_on_create)) && unblock_ok !== false };
}
const draw = (r) => {
  const d = pick(r, [0, 50, 250, 800, 2000, 4500, 9000, "never"]);
  return { create_delay_ms: typeof d === "number" && d > 0 ? jitter(r, d) : d, create_retries: pick(r, [1, 1, 3]), create_with_arm: r() < 0.5, fault: pick(r, ["F2", "F3", "none"]), answer_supply: r() < 0.5, check_unblock: r() < 0.3 };
};
runFamily({ family: "RT1b", n: N, draw, one }).catch((e) => { console.error(e); process.exit(1); });
