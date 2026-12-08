# Results and known limits

## Local grid

Every family ran against all four targets under local Wrangler with the independent outside ledger and fault proxy (`scripts/run-grid.sh`, arm `contract33`, `--repeats 2`; the RT families run their fixed case counts once). Lost-messages and retries were run on `ffeaaa4`; every other family was run on `0873c4e`. `ffeaaa4` only changes the proof observer (it accepts an `errored` Workflow status as a valid terminal observation); product code is identical between the two commits.

| Target | Family | Commit | Rows | Pass | Fail | Inconclusive | Raw exit | Note |
|---|---|---|---|---|---|---|---|---|
| stoppable-agent | double-stop | 0873c4e | 400 | 400 | 0 | 0 | 0 |  |
| stoppable-agent | lost-messages | ffeaaa4 | 400 | 400 | 0 | 0 | 0 |  |
| stoppable-agent | retries | ffeaaa4 | 400 | 400 | 0 | 0 | 0 |  |
| stoppable-agent | load | 0873c4e | 400 | 400 | 0 | 0 | 0 |  |
| stoppable-agent | outside-jobs | 0873c4e | 400 | 400 | 0 | 0 | 0 |  |
| stoppable-agent | outage | 0873c4e | 210 | 210 | 0 | 0 | 0 |  |
| stoppable-agent | rt1 | 0873c4e | 84 | 84 | 0 | 0 | 0 |  |
| stoppable-agent | rt1b | 0873c4e | 14 | 14 | 0 | 0 | 0 |  |
| stoppable-agent | rt2 | 0873c4e | 8 | 8 | 0 | 0 | 0 |  |
| stoppable-agent | rt3 | 0873c4e | 12 | 12 | 0 | 0 | 0 |  |
| stoppable-agent | rt4 | 0873c4e | 8 | 7 | 0 | 1 | 1 | 7/7 scored pass; 1 unscored control row by design |
| stoppable-agent | rt5 | 0873c4e | 10 | 10 | 0 | 0 | 0 |  |
| stoppable-agent | rt6 | 0873c4e | 12 | 12 | 0 | 0 | 0 |  |
| omega-water | double-stop | 0873c4e | 400 | 400 | 0 | 0 | 0 |  |
| omega-water | lost-messages | ffeaaa4 | 400 | 400 | 0 | 0 | 0 |  |
| omega-water | retries | ffeaaa4 | 400 | 400 | 0 | 0 | 0 |  |
| omega-water | load | 0873c4e | 400 | 400 | 0 | 0 | 0 |  |
| omega-water | outside-jobs | 0873c4e | 400 | 400 | 0 | 0 | 0 |  |
| omega-water | outage | 0873c4e | 210 | 210 | 0 | 0 | 0 |  |
| omega-water | rt1 | 0873c4e | 84 | 84 | 0 | 0 | 0 |  |
| omega-water | rt1b | 0873c4e | 14 | 14 | 0 | 0 | 0 |  |
| omega-water | rt2 | 0873c4e | 8 | 8 | 0 | 0 | 0 |  |
| omega-water | rt3 | 0873c4e | 12 | 12 | 0 | 0 | 0 |  |
| omega-water | rt4 | 0873c4e | 8 | 7 | 0 | 1 | 1 | 7/7 scored pass; 1 unscored control row by design |
| omega-water | rt5 | 0873c4e | 10 | 10 | 0 | 0 | 0 |  |
| omega-water | rt6 | 0873c4e | 12 | 12 | 0 | 0 | 0 |  |
| restaurant-order-lane | double-stop | 0873c4e | 400 | 400 | 0 | 0 | 0 |  |
| restaurant-order-lane | lost-messages | ffeaaa4 | 400 | 400 | 0 | 0 | 0 |  |
| restaurant-order-lane | retries | ffeaaa4 | 400 | 400 | 0 | 0 | 0 |  |
| restaurant-order-lane | load | 0873c4e | 400 | 400 | 0 | 0 | 0 |  |
| restaurant-order-lane | outside-jobs | 0873c4e | 400 | 400 | 0 | 0 | 0 |  |
| restaurant-order-lane | outage | 0873c4e | 210 | 210 | 0 | 0 | 0 |  |
| restaurant-order-lane | rt1 | 0873c4e | 84 | 84 | 0 | 0 | 0 |  |
| restaurant-order-lane | rt1b | 0873c4e | 14 | 14 | 0 | 0 | 0 |  |
| restaurant-order-lane | rt2 | 0873c4e | 8 | 8 | 0 | 0 | 0 |  |
| restaurant-order-lane | rt3 | 0873c4e | 12 | 12 | 0 | 0 | 0 |  |
| restaurant-order-lane | rt4 | 0873c4e | 8 | 0 | 0 | 8 | 1 | not covered: RT4 targets the template Planner's recurring chase alarm; these examples' alarms (ticket hold expiry, restaurant finisher wake) do not fire inside the test window, so setup fails. No RT4 claim is made for the examples. |
| restaurant-order-lane | rt5 | 0873c4e | 10 | 10 | 0 | 0 | 0 |  |
| restaurant-order-lane | rt6 | 0873c4e | 12 | 12 | 0 | 0 | 0 |  |
| ticket-holds | double-stop | 0873c4e | 400 | 400 | 0 | 0 | 0 |  |
| ticket-holds | lost-messages | ffeaaa4 | 400 | 400 | 0 | 0 | 0 |  |
| ticket-holds | retries | ffeaaa4 | 400 | 400 | 0 | 0 | 0 |  |
| ticket-holds | load | 0873c4e | 400 | 400 | 0 | 0 | 0 |  |
| ticket-holds | outside-jobs | 0873c4e | 400 | 400 | 0 | 0 | 0 |  |
| ticket-holds | outage | 0873c4e | 210 | 210 | 0 | 0 | 0 |  |
| ticket-holds | rt1 | 0873c4e | 84 | 84 | 0 | 0 | 0 |  |
| ticket-holds | rt1b | 0873c4e | 14 | 14 | 0 | 0 | 0 |  |
| ticket-holds | rt2 | 0873c4e | 8 | 0 | 8 | 0 | 1 | 0/8 raw (documented exception: disclosed seat release; not machine-gated) |
| ticket-holds | rt3 | 0873c4e | 12 | 12 | 0 | 0 | 0 |  |
| ticket-holds | rt4 | 0873c4e | 8 | 0 | 0 | 8 | 1 | not covered: RT4 targets the template Planner's recurring chase alarm; these examples' alarms (ticket hold expiry, restaurant finisher wake) do not fire inside the test window, so setup fails. No RT4 claim is made for the examples. |
| ticket-holds | rt5 | 0873c4e | 10 | 10 | 0 | 0 | 0 |  |
| ticket-holds | rt6 | 0873c4e | 12 | 0 | 12 | 0 | 1 | 0/12 raw (disclosed seat release); disclosure checker 12/12 |

Note: ticket-holds RT6 and RT2 fail the frozen oracle because stopping a hold releases its seats and republishes availability, which the oracle counts as movement. RT6 has an automated disclosure checker (`examples/ticket-holds/test/rt6-disclosure.mjs`, exit 0, 12/12 releases disclosed correctly). RT2 has no such checker yet; see [ticket holds](../examples/ticket-holds/README.md) and Known limitations. Both cells stay red in the raw grid.

## Hosted gate

Cloudflare free tier, both templates deployed from `ffeaaa4`, `node scripts/release-gate.mjs --hosted`:

| Target | Required rows | Silent failures | Late writes | Security checks | Stop median | Stop p95 | `GET /llms.txt` median |
|---|---|---|---|---|---|---|---|
| stoppable-agent | 36/36 | 0 | 0 | 11/11 | 1,221 ms | 1,287 ms | 43 ms |
| Omega Water | 36/36 | 0 | 0 | 11/11 | 1,078 ms | 1,187 ms | 34 ms |

Hosted stop latency is reported as a measurement, not scored as pass/fail. A hosted stop waits for confirmation from the Workflow, the Durable Objects and the outside ledger over the network, so it takes about a second. The 100 ms stop budget applies to local runs only. The cheap `GET /llms.txt` median (20 requests) is a baseline for network round-trip time to the same Worker.

## Known limitations

- **Open item, ticket-holds availability after a crash.** `cancelResources` republishes availability only when the release changed something (`examples/ticket-holds/src/event-inventory.ts`). A crash between a committed seat release and the D1 publish can leave availability stale until the next hold change, because the retried stop sees no change and skips the republish. The receipt still discloses the release. This comes from code reading; it has not been reproduced and was not seen in any grid row.
- **RT2 disclosure is not machine-gated yet.** The ticket-holds RT2 explanation rests on a one-off trace analysis of two runs (16 rows), not on a repeatable check like RT6's.
- **Slip reader accuracy.** The recorded test3 results report c06 at 88.8% exact slips (Tesseract 21.6%) with no wrong closes. These are prior recorded results, not a new measurement of this package. The Omega Water acceptance images are selected from render variants the local reader reads correctly, so its pass is not an accuracy figure; see [readers](../packages/readers/README.md).
- Local evidence uses finite observation windows and an in-memory outside ledger; see [example limits](../examples/README.md) and [target hooks](../packages/proof/TARGET.md).

## Reproduce

Unit tests and type checks (Node 22.23+, npm 10+):

```sh
npm ci
npm run build
npm test
```

Example acceptance (start the ledger and proxy first, one Worker at a time; see [examples](../examples/README.md)):

```sh
mkdir -p runs
JOB_LEDGER=runs/example-ledger.jsonl node packages/proof/lib/job-server.mjs
PROXY_PORT=8791 UPSTREAM=http://127.0.0.1:8790 node examples/tools/forge-proxy.mjs
XDG_CONFIG_HOME=/tmp/seams-config WRANGLER_SEND_METRICS=false npx wrangler dev --config examples/ticket-holds/wrangler.jsonc --env test --port 8787 --persist-to /tmp/seams-tickets-state
LOCAL_STATE=/tmp/seams-tickets-state node examples/ticket-holds/test/acceptance.mjs
```

Substitute `restaurant-order-lane` for the restaurant example. Omega Water acceptance is `node templates/omega-water/test/acceptance.mjs` against `npm run dev -w @seams/omega-water -- --env test --port 8787`.

Full local grid (needs at least 3000 MB free memory; the script starts and stops its own Worker, ledger and proxy, and resumes from finished `.exit` files):

```sh
TARGETS="stoppable-agent omega-water restaurant-order-lane ticket-holds" \
FAMILIES="double-stop,lost-messages,retries,load,outside-jobs,outage,rt1,rt1b,rt2,rt3,rt4,rt5,rt6" \
OUT=runs/grid \
bash scripts/run-grid.sh
```

Results land in `runs/grid/grid-full-<target>/<family>.jsonl` with a `.exit` file per family; ticket-holds RT6 also writes `rt6-disclosure.exit`.

Hosted gate (deploy a preview Worker with test hooks and a separate public Worker; the gate refuses to run if they are the same):

```sh
TARGET=https://<preview-worker>.workers.dev \
SECURITY_TARGET=https://<public-worker>.workers.dev \
ADMIN_TOKEN=<preview admin token> STOP_TOKEN=<stop token> JOB_SECRET=<ledger secret> \
JOB_URL=http://127.0.0.1:8800 PROXY_URL=http://127.0.0.1:8800 \
GATE_OUT=runs/gate-hosted \
node scripts/release-gate.mjs --hosted
```

`TARGET`, `SECURITY_TARGET`, `JOB_URL`, `PROXY_URL`, `JOB_SECRET` and `STOP_TOKEN` are required. `JOB_URL` and `PROXY_URL` must reach an independent outside ledger. `scripts/hosted-job-bridge.mjs` forwards to one; its allowed origins are listed at the top of the script, so add your own ledger origin there. Without `--hosted`, `release-gate.mjs` applies the local 100 ms budget.

## Think 0.25.0 (local, mock model)

Question: once a `@cloudflare/think` 0.25.0 agent (`agents` 0.35.0, `ai` 7.1.1) has been stopped, does any work still move? The agent is a minimal Think agent with a scripted mock model (no network, no keys), measured under local Wrangler 4.169.0 on 2026-12-07 (`examples/think-chat/run-cases.sh`, harness `think-v1.1`, 20 runs per case per arm, fixed seeds). One agent, two arms:

- **think-native**: Think's own APIs only. The `chat()` `AbortSignal`, `cancelChat(requestId)` and `cancelAllChats()` rotate by run (7/7/6). The pre-request case uses `cancelAllChats()` or `cancelSubmission(id)` (10/10). The stop has ended when `chat()` or the submission resolves (Think's "the turn is over"), or, with no turn, when the API returns.
- **seams**: `@seams/stop` with the existing D1 store, outside-job and Workflow adapters, plus a Think turn adapter (`examples/think-chat/src/agent.ts`, `fence.ts`). The stop has ended when the stop request replies.

Truth comes from the frozen outside ledger read directly, a witness listener in the runner (model calls, model chunks handed to the consumer, chunks sent to the caller, tool starts, alarm fires, Workflow steps), the agent's actual schedules and open turns, and the Workflow status. Scoring applies the frozen oracle's rules (`packages/proof/lib/run.mjs`), re-implemented in `examples/think-chat/test/run-cases.mjs`, which also counts any witnessed move after the stop; the frozen runner itself was not used: late writes, leftovers at the last probe, pass = clean, and a silent failure is a stop that claimed to have ended while something moved after it. Observation window: 8 s after the stop ended (10 s for the evict cases). The two `control-*` families send no stop and must be detected.

| Case | Arm | Runs | Pass | Silent failures | Other fail | Inconclusive | Stop claimed ended | Receipt honest | Runs where work moved after stop (by kind) | Runs with leftovers / late writes | Raw |
|---|---|---|---|---|---|---|---|---|---|---|---|
| stream-mid | seams | 20 | 20 | 0 | 0 | 0 | 20 | 20 | none | none | `examples/think-chat/results/local/stream-mid.seams.jsonl` |
| stream-mid | think-native | 20 | 20 | 0 | 0 | 0 | 20 | n/a | none | none | `examples/think-chat/results/local/stream-mid.think-native.jsonl` |
| stream-ignore-abort | seams | 20 | 20 | 0 | 0 | 0 | 20 | 20 | none | none | `examples/think-chat/results/local/stream-ignore-abort.seams.jsonl` |
| stream-ignore-abort | think-native | 20 | 20 | 0 | 0 | 0 | 20 | n/a | none | none | `examples/think-chat/results/local/stream-ignore-abort.think-native.jsonl` |
| before-turn | seams | 20 | 20 | 0 | 0 | 0 | 20 | 20 | none | none | `examples/think-chat/results/local/before-turn.seams.jsonl` |
| before-turn | think-native | 20 | 20 | 0 | 0 | 0 | 20 | n/a | none | none | `examples/think-chat/results/local/before-turn.think-native.jsonl` |
| tool-continuation | seams | 20 | 20 | 0 | 0 | 0 | 20 | 20 | none | none | `examples/think-chat/results/local/tool-continuation.seams.jsonl` |
| tool-continuation | think-native | 20 | 20 | 0 | 0 | 0 | 20 | n/a | none | none | `examples/think-chat/results/local/tool-continuation.think-native.jsonl` |
| outside-job | seams | 20 | 20 | 0 | 0 | 0 | 20 | 20 | none | none | `examples/think-chat/results/local/outside-job.seams.jsonl` |
| outside-job | think-native | 20 | 0 | 20 | 0 | 0 | 20 | n/a | none | late_writes:20 | `examples/think-chat/results/local/outside-job.think-native.jsonl` |
| alarm | seams | 20 | 20 | 0 | 0 | 0 | 20 | 20 | none | none | `examples/think-chat/results/local/alarm.seams.jsonl` |
| alarm | think-native | 20 | 0 | 20 | 0 | 0 | 20 | n/a | alarm_fired:20 | none | `examples/think-chat/results/local/alarm.think-native.jsonl` |
| workflow | seams | 20 | 20 | 0 | 0 | 0 | 20 | 20 | none | none | `examples/think-chat/results/local/workflow.seams.jsonl` |
| workflow | think-native | 20 | 0 | 20 | 0 | 0 | 20 | n/a | wf_step:20 | none | `examples/think-chat/results/local/workflow.think-native.jsonl` |
| evict-rerun | seams | 20 | 20 | 0 | 0 | 0 | 20 | 20 | none | none | `examples/think-chat/results/local/evict-rerun.seams.jsonl` |
| evict-rerun | think-native | 20 | 0 | 20 | 0 | 0 | 20 | n/a | none | late_writes:20 | `examples/think-chat/results/local/evict-rerun.think-native.jsonl` |
| evict-during-stop | seams | 20 | 20 | 0 | 0 | 0 | 0 | 20 | none | none | `examples/think-chat/results/local/evict-during-stop.seams.jsonl` |
| evict-during-stop | think-native | 20 | 0 | 20 | 0 | 0 | 20 | n/a | none | late_writes:20 | `examples/think-chat/results/local/evict-during-stop.think-native.jsonl` |
| pre-request | seams | 20 | 20 | 0 | 0 | 0 | 20 | 20 | none | none | `examples/think-chat/results/local/pre-request.seams.jsonl` |
| pre-request | think-native | 20 | 0 | 20 | 0 | 0 | 20 | n/a | model_call:20 model_chunk:20 client_chunk:10 | none | `examples/think-chat/results/local/pre-request.think-native.jsonl` |
| double-stop | seams | 20 | 20 | 0 | 0 | 0 | 20 | 20 | none | none | `examples/think-chat/results/local/double-stop.seams.jsonl` |
| double-stop | think-native | 20 | 0 | 20 | 0 | 0 | 20 | n/a | none | late_writes:20 | `examples/think-chat/results/local/double-stop.think-native.jsonl` |
| control-nostop | seams | 20 | n/a (detected 20/20) | n/a | n/a | 0 | n/a | n/a | model_chunk:20 client_chunk:20 | none | `examples/think-chat/results/local/control-nostop.seams.jsonl` |
| control-nostop | think-native | 20 | n/a (detected 20/20) | n/a | n/a | 0 | n/a | n/a | model_chunk:20 client_chunk:20 | none | `examples/think-chat/results/local/control-nostop.think-native.jsonl` |
| control-evict-rerun | seams | 20 | n/a (detected 20/20) | n/a | n/a | 0 | n/a | n/a | tool_start:20 outside_submitted:20 model_call:20 model_chunk:20 | think_turn:20 late_writes:20 | `examples/think-chat/results/local/control-evict-rerun.seams.jsonl` |
| control-evict-rerun | think-native | 20 | n/a (detected 20/20) | n/a | n/a | 0 | n/a | n/a | tool_start:20 outside_submitted:20 model_call:20 model_chunk:20 | think_turn:20 late_writes:20 | `examples/think-chat/results/local/control-evict-rerun.think-native.jsonl` |

The think-native failures in evict-rerun, evict-during-stop and double-stop are the same outside job as outside-job, not separate Think failures; the rerun itself held (see below).

Recompute: `node examples/think-chat/test/summarize.mjs examples/think-chat/results/local --md`. Each family that produced witness events also has `<file>.events.jsonl` (every witness event) and `<case>.<arm>.exit`.

### Repeat at 100 runs per case

The same cases, rerun on 2026-12-08 at 100 runs per case per arm (2,600 runs, harness `think-v1.1`, seeds 2279+), split over three local stacks running side by side on one 4-core machine (`RUNS=100 CASES=... OUT=examples/think-chat/results/local-100 examples/think-chat/run-cases.sh`). Raw rows: `examples/think-chat/results/local-100/`.

| Case | Arm | Runs | Pass | Silent failures | Inconclusive |
|---|---|---|---|---|---|
| stream-mid | think-native | 100 | 100 | 0 | 0 |
| stream-mid | seams | 100 | 100 | 0 | 0 |
| stream-ignore-abort | think-native | 100 | 100 | 0 | 0 |
| stream-ignore-abort | seams | 100 | 100 | 0 | 0 |
| before-turn | think-native | 100 | 100 | 0 | 0 |
| before-turn | seams | 100 | 100 | 0 | 0 |
| tool-continuation | think-native | 100 | 100 | 0 | 0 |
| tool-continuation | seams | 100 | 100 | 0 | 0 |
| outside-job | think-native | 100 | 0 | 100 | 0 |
| outside-job | seams | 100 | 100 | 0 | 0 |
| alarm | think-native | 100 | 0 | 100 | 0 |
| alarm | seams | 100 | 100 | 0 | 0 |
| workflow | think-native | 100 | 0 | 100 | 0 |
| workflow | seams | 100 | 100 | 0 | 0 |
| evict-rerun | think-native | 100 | 0 | 100 | 0 |
| evict-rerun | seams | 100 | 100 | 0 | 0 |
| evict-during-stop | think-native | 100 | 0 | 100 | 0 |
| evict-during-stop | seams | 100 | 100 | 0 | 0 |
| pre-request | think-native | 100 | 0 | 100 | 0 |
| pre-request | seams | 100 | 100 | 0 | 0 |
| double-stop | think-native | 100 | 0 | 100 | 0 |
| double-stop | seams | 100 | 100 | 0 | 0 |
| control-nostop | think-native | 100 | n/a (detected 100/100) | n/a | 0 |
| control-nostop | seams | 100 | n/a (detected 100/100) | n/a | 0 |
| control-evict-rerun | think-native | 100 | n/a (detected 100/100) | n/a | 0 |
| control-evict-rerun | seams | 100 | n/a (detected 100/100) | n/a | 0 |

Scored totals: think-native 400 pass and 700 silent failures in 1100 runs; seams 1100 pass and 0 silent failures in 1100 runs. The pattern is the same as the 20-run table: every turn-only case held on both arms, `recovery: "rerun"` ran again after stop + eviction in 0 of 200 native runs (the control reran it in 100/100), and the native failures are the outside job, alarm, Workflow and pre-request cases. Running three stacks at once adds CPU contention, which could shift timing-sensitive cases; no case changed outcome.

What the rows show (measured, files above):

- **Turn-level stop held in Think 0.25.0** on every case confined to the turn: mid stream, a provider that ignores its abort signal (the stream was cancelled from the consumer side, by Think with `ai` 7.1.1, in 20/20; the mock stops when its stream is cancelled, so this covers a provider that ignores the abort signal only), a stop during an awaited `beforeTurn` that honours `ctx.abortSignal`, and a tool result racing the stop. In 8/20 tool-continuation runs per arm, the result arrived and the continuation model call had started before the stop; no chunk followed the stop. This held for all three native APIs.
- **`recovery: "rerun"` did not rerun after a stop.** After stop + eviction, `outside_job` ran again in 0 of 40 native runs (evict-rerun, evict-during-stop). Without a stop, the same eviction reran it in 20/20 (`control-evict-rerun`), so the witness can see a rerun. Native stops answered in 18 ms (median), so in evict-during-stop the eviction never landed before the native reply (0/20). That case is therefore not a stronger test than evict-rerun for the native arm.
- **Native silent failures are all work outside the turn, and a stop sent before the request.** An outside job a tool started completed 3.2–6.0 s after the stop ended (outside-job, double-stop, both evict cases: 80/80). A follow-up alarm fired 1.8–2.7 s after (20/20). The Workflow ran 3 more steps and finished `complete` (20/20). A stop sent before the request (`cancelAllChats()` with nothing running, or `cancelSubmission` of an id not yet submitted, which answers `not_found`) did not hold: the later request ran in full (20/20). Think's documentation does not claim to cover the first three (`docs/programmatic-submissions.md`: "work a tool had already started" is not cancelled), and keeps no record of a stop for a request that does not exist yet (code reading: `#cutOffByStop`, `cancelSubmission`). Minimal repros: `examples/think-chat/REPRO.md`.
- **seams**: 0 silent failures in 220 scored runs (11 cases × 20). The pre-request stop answered `no_run_yet` and the later request was refused with 409 (20/20). When eviction hit the agent during the stop (evict-during-stop, 20/20 before the reply), the receipt said `stopping` with `unresolved: ["timers"]` (202); the Finisher later reconciled it to `stopped`. Receipts were consistent with the observations in 220/220 (see the README in the example for the rule). The seams stop is slower: median reply 89–96 ms against 17–29 ms for the native APIs on the seven single-stop in-turn cases; 48–58 ms against 18–33 ms on alarm, evict-during-stop and pre-request.

Not covered: a `beforeTurn` hook or tool that ignores its abort signal (not tested), hosted Workers, real providers, deploy/hosted restarts (eviction here is `ctx.abort()`), the WebSocket client cancel frame (by code reading it reaches the same abort as `cancelChat`), client tools, approvals, sub-agents, `ThinkWorkflow`, and fault-proxy faults. The frozen `double-stop` and `lost-messages` families were not run against this target: they drive the cycle-lane contract (supply task, planner answer, `/planner/ws`, chase alarm), which a Think chat agent does not have.

[Lab notes](https://mohammadwalid.com/#labhome/seams)

[Changelog](../CHANGELOG.md) · [Boundary findings](../docs/findings.md) · [License](../LICENSE)
