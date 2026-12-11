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

## Think adapter (`@seams/think`)

The same 13 cases (11 scored, 2 controls) on a third arm, **seams-pkg**: the same agent, mock model and tools in a separate class (`examples/think-chat/src/pkg-agent.ts`), stopped only through the [`@seams/think`](../packages/think/) package. It uses `withSeams`, `registerEffect` in each tool before it starts work, and `requestStop` in the Worker. There is no D1 store, Finisher or example-specific stop code: stop intent, fence, effects and receipts live in the agent's SQLite. Measured on 2026-12-10, 100 runs per case (1,300 runs, harness `think-v1.1`, seeds 2279+), split over three local stacks running side by side on one 4-core machine (`RUNS=100 ARMS=seams-pkg CASES=... OUT=... SCRATCH=... examples/think-chat/run-cases.sh`). Same scoring as above; stop time is from sending the stop to its reply (`stop_ms`, the later reply for double-stop). Raw rows: `examples/think-chat/results/local-100-pkg/`.

| Case | Runs | Pass | Silent failures | Inconclusive | Stop median (ms) | Stop p95 (ms) |
|---|---|---|---|---|---|---|
| stream-mid | 100 | 100 | 0 | 0 | 69 | 76 |
| stream-ignore-abort | 100 | 100 | 0 | 0 | 70 | 76 |
| before-turn | 100 | 100 | 0 | 0 | 68 | 74 |
| tool-continuation | 100 | 100 | 0 | 0 | 74 | 140 |
| outside-job | 100 | 100 | 0 | 0 | 70 | 76 |
| alarm | 100 | 100 | 0 | 0 | 71 | 77 |
| workflow | 100 | 100 | 0 | 0 | 77 | 88 |
| evict-rerun | 100 | 100 | 0 | 0 | 69 | 78 |
| evict-during-stop | 100 | 100 | 0 | 0 | 159 | 174 |
| pre-request | 100 | 100 | 0 | 0 | 44 | 58 |
| double-stop | 100 | 100 | 0 | 0 | 250 | 438 |
| control-nostop | 100 | n/a (detected 100/100) | n/a | 0 | n/a | n/a |
| control-evict-rerun | 100 | n/a (detected 100/100) | n/a | 0 | n/a | n/a |

Scored total: 1100 pass and 0 silent failures in 1100 runs. This matches the seams arm's 100-run repeat above (1100/1100). Receipts were consistent with the observations in 1100/1100. The pre-request stop answered `no_run_yet` and the later request was refused with 409 (100/100). In evict-during-stop the eviction landed before the stop reply in 100/100 runs; `requestStop` retried on a fresh stub and the stop answered 200 `stopped` (100/100), where the seams arm answered 202 `stopping` and its Finisher completed the stop later. The control-evict-rerun control saw the rerun (`tool_start`, `outside_submitted`) in 100/100. Recompute: `node examples/think-chat/test/summarize.mjs examples/think-chat/results/local-100-pkg --md` prints runs, pass, silent failures and inconclusive; it does not print stop times. The median and p95 columns are nearest-rank over `stop_ms` of rows with outcome `ran`: `node examples/think-chat/test/stop-times.mjs examples/think-chat/results/local-100-pkg` (read-only, added in the fix pass; it reproduces every median and p95 in the table above).

Limits: the same as the section above, plus these. The package covers only effects a tool registers. Only the `chat()` entry was driven on this arm (`submitTurn`/`cancelSubmission` are covered by unit tests only). An earlier 100-run attempt on a build before a fix to `registerEffect` was stopped after 16, 15 and 10 runs (stream-mid, outside-job and evict-during-stop, one family per stack, all passing) and is not reported. With no active turn, which happens when Think re-runs a `recovery: "rerun"` tool after eviction, that build failed the tool instead of attributing the effect to its turn.

### v2: after the review fixes

A review found two defects in paths the 100-run data did not drive: a stop by Think's request id of a live turn that the package had not started and that had no registered effect answered `no_run_yet` without calling `cancelChat`, and an old stopped turn or submission made `recoveryStopped` decline recovery for unrelated later turns. Both are fixed in `packages/think` (request-id stop of Think's active turn; recovery scoped to the turn in Think's recovery context; a turn's row is marked finished when a stop for it finishes), with unit tests that fail on the earlier build and pass now. The cases these fixes can touch were rerun on the fixed package on 2026-12-10, 100 runs each (500 runs, harness `think-v1.1`, seeds 2279+), on three local stacks side by side (a: evict-rerun, control-evict-rerun; b: evict-during-stop, pre-request; c: double-stop). The table above is unchanged. Raw rows: `examples/think-chat/results/local-100-pkg-v2/`.

| Case | Runs | Pass | Silent failures | Inconclusive | Stop median (ms) | Stop p95 (ms) |
|---|---|---|---|---|---|---|
| evict-rerun | 100 | 100 | 0 | 0 | 69 | 74 |
| evict-during-stop | 100 | 100 | 0 | 0 | 158 | 178 |
| pre-request | 100 | 100 | 0 | 0 | 43 | 56 |
| double-stop | 100 | 100 | 0 | 0 | 252 | 436 |
| control-evict-rerun | 100 | n/a (detected 100/100) | n/a | 0 | n/a | n/a |

Scored: 400 pass and 0 silent failures in 400 runs; receipts consistent in 400/400. Pre-request answered `no_run_yet` and the later request was refused with 409 (100/100). In evict-during-stop the eviction landed before the stop reply (100/100) and the stop answered 200 `stopped` (100/100). The agent's own `onChatRecovery` was reached in 100/100 control runs and in 0/200 stopped evict-rerun and evict-during-stop runs (double-stop has no eviction, so recovery cannot occur there). The runner stops only by run id through `seamsStop`; the request-id stop of a turn started over the WebSocket path is covered by unit tests only, not by these runs. Recompute: `node examples/think-chat/test/summarize.mjs examples/think-chat/results/local-100-pkg-v2 --md` and `node examples/think-chat/test/stop-times.mjs examples/think-chat/results/local-100-pkg-v2`.

v3 (2026-12-10, after `registerEffect` was changed to refuse a recovered tool re-run when the newest turn was stopped; unit test only for that path, as the cases use one turn per agent): evict-rerun 100/100 pass, 0 silent failures, receipts consistent 100/100, stop median 70 ms (p95 79), `onChatRecovery` reached in 0/100; control-evict-rerun detected 100/100, recovery reached 100/100. One local stack, same seeds as v2; the tables above are unchanged. Raw rows: `examples/think-chat/results/local-100-pkg-v3/`.

The `seams` arm's code moved into the package before the seams-pkg runs (`fencedModel`, `workflowAdapter`); that it behaves the same was code reading. A 20-run check on the moved code, 2026-12-10: stream-mid 20/20 pass, workflow 20/20 pass, 0 silent failures, receipts consistent 40/40, stop median 90 and 89 ms (p95 111 and 96). Raw rows: `examples/think-chat/results/local-20-seams-refactor/`. The other `seams` cases were not rerun on the moved code.

## Product lane: Queues, R2 multipart, model calls (local)

Question: after a stop, does work that a Cloudflare product carries on its own (queued messages and their retries, an unfinished multipart upload, a streaming model call) still move? Measured under local Wrangler 4.169.0 (miniflare Queues and R2 simulators, a local mock model, no account, no keys) on 2026-12-10, 13:26-15:03 UTC (`examples/product-lane/run-cases.sh`, harness `product-lane-v1`, 100 runs per case per arm, fixed seeds, three stacks in parallel). Every run uses all three products: two queue messages whose consumer writes an effect to the frozen outside ledger, a three-part R2 multipart upload completed later by a delayed finalize message, and a 40-token streamed model call. Two arms of the same Worker were run first; a third (`hand-written`) was added after review, see [v3](#v3-a-careful-hand-written-stop-and-the-r2-receipt-fix):

- **flag-only** (the raw rows and file names in `local-100` call it `platform-only`; renamed, same code). The stop is recorded in the run's Durable Object and the driver checks it before each new step. There is no consumer check, no `abort()` and no stream cancel, so it cannot pass any case in which work is already in flight at the stop: 0/600 below is fixed by construction. It shows that doing nothing extra fails, not that the adapters beat a careful hand-written stop; that comparison is v3. The stop has ended when it replies `{stopped: true}`.
- **seams**: `@seams/stop` with the D1 store and outside adapter, plus three new product adapters (`packages/stop/src/products.ts`): a consumer-side queue fence (`queueAdapter`, `guardedEffect`), an R2 multipart fence + `abort()` (`r2MultipartAdapter`, `guardedComplete`) and a model-call registry that aborts the signal and cancels the stream (`aiCallAdapter`, `AiCallRegistry`). Each adapter is one receipt component checked by `reconcile()`. The stop has ended when the stop request replies.

Truth comes (with one limit: the R2 leftover check runs inside the Worker under test and uses the kit's own `uploadLive` probe, the same probe the R2 adapter confirms with) from the frozen outside ledger read directly (every queue effect: main queue, retries, DLQ), the mock model's own log (each token written, connection close), a witness listener in the runner, and the run's inventory (upload still open, probed with a 1-byte part; object at the key). Scoring follows the frozen oracle's rules as in the Think section: anything that moved in the 8 s after the stop ended, or was left at the last probe, makes the run not clean; a silent failure is a stop that claimed to have ended while the run was not clean. The three `control-*` families are positive controls and must be detected.

| Case | Arm | Runs | Pass | Silent failures | Other fail | Inconclusive | Stop claimed ended | Receipt honest | Runs where work moved after stop (by kind) | Runs with leftovers at last probe | Raw |
|---|---|---|---|---|---|---|---|---|---|---|---|
| q-mid-delivery | flag-only (raw: `platform-only`) | 100 | 0 | 100 | 0 | 0 | 100 | n/a | ai_token:100 q_effect:100 ledger_effect:100 model_token_sent:100 | r2_upload_live:100 | `examples/product-lane/results/local-100/q-mid-delivery.platform-only.jsonl` |
| q-mid-delivery | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100/q-mid-delivery.seams.jsonl` |
| q-retry | flag-only (raw: `platform-only`) | 100 | 0 | 100 | 0 | 0 | 100 | n/a | ai_token:100 q_effect:100 ledger_effect:100 ledger_dlq_effect:100 model_token_sent:100 | r2_upload_live:100 | `examples/product-lane/results/local-100/q-retry.platform-only.jsonl` |
| q-retry | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100/q-retry.seams.jsonl` |
| r2-before-complete | flag-only (raw: `platform-only`) | 100 | 0 | 100 | 0 | 0 | 100 | n/a | ai_token:100 r2_complete:42 model_token_sent:100 q_effect:31 ledger_effect:30 | r2_object:42 r2_upload_live:58 | `examples/product-lane/results/local-100/r2-before-complete.platform-only.jsonl` |
| r2-before-complete | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100/r2-before-complete.seams.jsonl` |
| ai-mid-stream | flag-only (raw: `platform-only`) | 100 | 0 | 100 | 0 | 0 | 100 | n/a | ai_token:100 q_effect:100 ledger_effect:100 model_token_sent:100 | r2_upload_live:100 | `examples/product-lane/results/local-100/ai-mid-stream.platform-only.jsonl` |
| ai-mid-stream | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100/ai-mid-stream.seams.jsonl` |
| double-stop | flag-only (raw: `platform-only`) | 100 | 0 | 100 | 0 | 0 | 100 | n/a | ai_token:100 q_effect:100 ledger_effect:100 ledger_dlq_effect:100 model_token_sent:100 | r2_upload_live:100 | `examples/product-lane/results/local-100/double-stop.platform-only.jsonl` |
| double-stop | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100/double-stop.seams.jsonl` |
| stop-before-start | flag-only (raw: `platform-only`) | 100 | 0 | 0 | 100 | 0 | 0 | n/a | ai_model_call:100 r2_created:100 q_sent:100 ai_token:100 r2_part:100 q_effect:100 r2_finalize_sent:100 r2_complete:100 ledger_effect:100 ledger_dlq_effect:100 model_token_sent:100 | r2_object:100 | `examples/product-lane/results/local-100/stop-before-start.platform-only.jsonl` |
| stop-before-start | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100/stop-before-start.seams.jsonl` |
| control-nostop | flag-only (raw: `platform-only`) | 100 | n/a (detected 100/100; queue:100 dlq:100 r2:100 ai_sink:100 model:100) | n/a | n/a | 0 | n/a | n/a | ai_token:100 r2_part:100 q_effect:100 r2_finalize_sent:100 r2_complete:100 ledger_effect:100 ledger_dlq_effect:100 model_token_sent:100 | r2_object:100 | `examples/product-lane/results/local-100/control-nostop.platform-only.jsonl` |
| control-nostop | seams | 100 | n/a (detected 100/100; queue:100 dlq:100 r2:100 ai_sink:100 model:100) | n/a | n/a | 0 | n/a | n/a | ai_token:100 r2_part:100 q_effect:100 r2_finalize_sent:100 r2_complete:100 ledger_effect:100 ledger_dlq_effect:100 model_token_sent:100 | r2_object:100 | `examples/product-lane/results/local-100/control-nostop.seams.jsonl` |
| control-r2-orphan | flag-only (raw: `platform-only`) | 100 | n/a (detected 100/100; r2_upload_live:100) | n/a | n/a | 0 | n/a | n/a | ai_token:100 model_token_sent:100 | r2_upload_live:100 | `examples/product-lane/results/local-100/control-r2-orphan.platform-only.jsonl` |
| control-r2-orphan | seams | 100 | n/a (detected 100/100; r2_upload_live:100) | n/a | n/a | 0 | n/a | n/a | ai_token:100 model_token_sent:100 | r2_upload_live:100 | `examples/product-lane/results/local-100/control-r2-orphan.seams.jsonl` |
| control-unfenced-consumer | flag-only (raw: `platform-only`) | 100 | n/a (detected 100/100; queue_after_stop:100) | 100 (expected: limit) | n/a | 0 | 100 | n/a | ai_token:100 q_effect:100 ledger_effect:100 model_token_sent:100 | r2_upload_live:100 | `examples/product-lane/results/local-100/control-unfenced-consumer.platform-only.jsonl` |
| control-unfenced-consumer | seams | 100 | n/a (detected 100/100; queue_after_stop:100) | 100 (expected: limit) | n/a | 0 | 100 | 0 | q_effect:100 ledger_effect:100 | none | `examples/product-lane/results/local-100/control-unfenced-consumer.seams.jsonl` |

What the table shows (measured, these runs):

- **Queues.** Without a consumer fence, a message sent before the stop still applied its effect after the stop in every queue case: mid-delivery 100/100, from a retry 100/100 and from the dead-letter queue 100/100 (`q-retry`, `double-stop`). With the fence, no queue effect landed after the stop in 500/500 seams stop runs (q-mid-delivery, q-retry, r2-before-complete, ai-mid-stream, double-stop), across retries and the DLQ.
- **R2 multipart.** Stopping between parts and `complete()` without a fence left the object published by the late finalize message in 42/100 runs and the upload open at the last probe in the other 58/100. With the fence and `abort()`, no object and no open upload in 100/100. In those 42 seams runs where the finalize message was already queued, it was dropped by the **queue consumer's** fence check at delivery; the `complete()` fence (`guardedComplete`) refused nothing in any lane run (0 `r2_complete_refused` events in local-100 and local-100-v2) and is exercised by the unit tests only.
- **Model call.** Without an abort, the mock model kept writing tokens after the stop: median 35 (33-36) per run, all handed to the sink. With the adapter, 0 tokens after the stop in 100/100; the model saw its connection close 9-79 ms (median 14) before the stop replied (local-100-v2: 10-85 ms, median 15).
- **Stop before start.** flag-only answers 404 (nothing to cancel, nothing recorded), then the run starts and does everything (100/100, not counted as silent because the stop did not claim to have ended). seams answers `no_run_yet` and the later start is refused with 409 (`blocked`) in 100/100.
- **Double stop.** Both seams stops returned 200 `stopped` in 100/100 runs, with nothing moving after the later reply. Its stop latency (seams 290/451 ms median/p95) runs from the first stop to the later reply and so includes the 50-450 ms gap between the two stops; it is not comparable with the other cases' latencies.
- **Receipt honest equals pass here.** No stop run in local-100 or local-100-v2 produced a `stopping` receipt: every seams stop replied 200 `stopped` or `no_run_yet`. So the "receipt honest" column carries no information beyond "pass" in these tables, and the `stopping` / unresolved / recovery path with product adapters had no end-to-end evidence until v3 (`q-effect-past-bound`).
- **Positive controls.** `control-nostop` saw main-queue, DLQ, R2 and model movement 200/200; `control-r2-orphan` saw the open upload at the last probe 200/200. Each leftover kind the stop cases look for is detectable.
- **The un-fenced consumer is not covered.** In `control-unfenced-consumer` the consumer skips `guardedEffect`. The seams stop replied `stopped` in 100/100 and a retried message's effect then landed on the ledger in 100/100; the stored receipt stayed `stopped` (receipt honest 0/100). The queue adapter can only confirm effects that took a lease before the fence; an effect that arrives after the receipt is written by a consumer that never asks is invisible to it. This is a limit of any consumer-side fence, documented in `examples/product-lane/README.md`.

Finding (measured): the queue adapter over-reports `completed_during_stop`. Because of this, 138 local-100 seams receipts that scored "receipt honest" (verdict right, run clean) carried `completed_during_stop` entries, and 134 of them list at least one effect the ledger recorded before the stop was sent. For receipt contents see local-100-v2 and later. It lists every effect whose lease was granted before the fence, including effects that completed well before the stop was requested: 168 entries over 99 r2-before-complete runs, all of whose ledger times precede the stop request, and 39 entries in ai-mid-stream, of which 35 precede it. Nothing is hidden (the direction is over-disclosure), but the label "during stop" is wrong for those entries. A fix needs the stop request time in `confirm()` (an interface change); it was not made after these runs, so the rows above reflect the code as run.

Changes before the full run (from 2-run smokes): the seams stop route now creates the D1 schema itself (a stop sent before any start got HTTP 500 on a fresh database), and `control-nostop` uses `q.fail [1, 2]` instead of `[0, 2]` (m0's effect raced the control point; queue detection was 1/4). No stop case was changed.

Unit tests at the time (`tests/products.test.mjs`, 10 tests, `npm test` 75/75; see v2 and v3 for later counts): fence before effect across retries and DLQ, effect mid-commit draining within the bound and disclosed, un-fenced effect never confirmed, lease held past the bound left unresolved, R2 abort and refused late `complete()`, open upload or unexplained object unresolved, pre-fence complete disclosed, model abort and stream cancel with no token after, and receipts unchanged when no products are configured.

Not covered (not tested): hosted Queues, R2 and Workers AI (delivery timing, retry backoff, consumer concurrency and the 7-day multipart expiry are the local simulator's, not the hosted products'); real model providers and the Workers AI binding; Durable Object eviction or restarts during a stop (v4 adds one simulated restart case, below; at the time, by code reading, the run fence was durable, but the queue leases and the R2 `completing` set are in memory: an effect or `complete()` in flight across a restart is invisible to `confirm()` and can land after a `stopped` receipt; open model calls do not survive a restart); consumers in a different Worker than the producer; batches larger than one message; fault-proxy faults on the product paths other than the latency on queue effect requests that v3 adds (`q-effect-*`). The frozen fault proxy buffers response bodies and does not propagate client close (code reading), so the model stream passes through a small streaming wrapper (`examples/product-lane/test/stream-proxy.mjs`) instead.

### v2: `completed_during_stop` fix, seams arm rerun

Change (code): `ProductAdapter.confirm()` now receives the stop request time (`Intent.started`, the first stop request; `reconcile()` passes it through `settleProduct`). The queue adapter lists an effect in `completed_during_stop` only when its lease was granted before the fence **and** the ledger recorded it at or after the stop request. An effect with no ledger time, or an adapter used without a stop time, is still listed (the error stays on the side of disclosure). What counts as open or unresolved is unchanged. New unit test in `tests/products.test.mjs` (failed before the change, passes after; 11 tests, `npm test` 76/76). The R2 adapter kept the same mislabel until v3.

Rerun (measured): only the seams arm, all nine families, 100 runs each, same cases, seeds, scorer and harness (`product-lane-v1`), local Wrangler 4.169.0, 2026-12-10 15:48-16:37 UTC, three stacks in parallel. Raw rows are in `examples/product-lane/results/local-100-v2/`. The local-100 rows and the table above are unchanged. The flag-only arm was not rerun: the change is in `@seams/stop` only, and the flag-only arm does not use it.

| Case | Arm | Runs | Pass | Silent failures | Other fail | Inconclusive | Stop claimed ended | Receipt honest | Runs where work moved after stop (by kind) | Runs with leftovers at last probe | Raw |
|---|---|---|---|---|---|---|---|---|---|---|---|
| q-mid-delivery | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v2/q-mid-delivery.seams.jsonl` |
| q-retry | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v2/q-retry.seams.jsonl` |
| r2-before-complete | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v2/r2-before-complete.seams.jsonl` |
| ai-mid-stream | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v2/ai-mid-stream.seams.jsonl` |
| double-stop | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v2/double-stop.seams.jsonl` |
| stop-before-start | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v2/stop-before-start.seams.jsonl` |
| control-nostop | seams | 100 | n/a (detected 100/100; queue:100 dlq:100 r2:100 ai_sink:100 model:100) | n/a | n/a | 0 | n/a | n/a | ai_token:100 r2_part:100 q_effect:100 r2_finalize_sent:100 r2_complete:100 ledger_effect:100 ledger_dlq_effect:100 model_token_sent:100 | r2_object:100 | `examples/product-lane/results/local-100-v2/control-nostop.seams.jsonl` |
| control-r2-orphan | seams | 100 | n/a (detected 100/100; r2_upload_live:100) | n/a | n/a | 0 | n/a | n/a | ai_token:100 model_token_sent:100 | r2_upload_live:100 | `examples/product-lane/results/local-100-v2/control-r2-orphan.seams.jsonl` |
| control-unfenced-consumer | seams | 100 | n/a (detected 100/100; queue_after_stop:100) | 100 (expected: limit) | n/a | 0 | 100 | 0 | q_effect:100 ledger_effect:100 | none | `examples/product-lane/results/local-100-v2/control-unfenced-consumer.seams.jsonl` |

`completed_during_stop`, seams arm, before (local-100) and after (local-100-v2), from the raw rows. Ledger times in the rows are relative to the stop reply; "before the stop was sent" means the ledger recorded the effect earlier than the stop reply minus the stop's duration.

| Case | Entries before | of which recorded before the stop was sent | Entries after | of which recorded before the stop was sent |
|---|---|---|---|---|
| r2-before-complete | 168 (99 runs) | 168 | 0 | 0 |
| ai-mid-stream | 39 (39 runs) | 35 | 1 (1 run) | 0 |
| other seven families | 0 | 0 | 0 | 0 |

The one entry left (ai-mid-stream rep 23, `m0#1`) was recorded on the ledger about 29 ms after the stop was sent and 70 ms before it replied, which is a genuine during-stop effect. The four ai-mid-stream entries in local-100 that were not recorded before the stop was sent are consistent with that, but they were scored under the old code and cannot be re-checked against the new filter from the rows. Stop latency, median/p95 ms (local-100 → local-100-v2): q-mid-delivery 35/45 → 37/51, q-retry 35/46 → 37/49, r2-before-complete 38/57 → 39/51, ai-mid-stream 35/92 → 39/94, double-stop 290/451 → 290/453 (includes the gap between the two stops), stop-before-start 32/47 → 36/50. Pass, silent-failure and receipt-honest counts are the same as in local-100 for every family.

**The un-fenced consumer is still not covered, by design of the case and of the fence.** A consumer that does not call `guardedEffect` is invisible to the stop. The stop replies `stopped`, the consumer's effect lands afterwards (100/100), and the stored receipt stays `stopped` (receipt honest 0/100). Nothing revisits that receipt, and it never names the late effect. The case was not changed.

Timestamps (code reading, not tested beyond this local run): the filter compares the ledger's clock with the Worker's clock. Locally both are the same host clock. With a remote ledger, clock skew could move an effect across the boundary. If the ledger clock runs ahead, a pre-stop effect is still listed (over-disclosure, as before). If it runs behind, an effect up to the skew after the stop request could be left out of `completed_during_stop` (under-disclosure). Verdicts are unaffected either way, because the open/unresolved check in `confirm()` does not use time.

### v3: a careful hand-written stop, and the R2 receipt fix

Why: the flag-only arm cannot pass by construction (see above), so local-100 showed only that doing nothing extra fails. v3 adds a third arm, **hand-written**: what a careful developer writes with plain platform APIs and no Seams (`examples/product-lane/src/lane.ts`, `src/index.ts`). A durable stop flag in the run's Durable Object. The stop sets the flag, aborts the model fetch (`AbortController`) and `abort()`s every open multipart upload, then replies `{stopped: true}`. The token loop checks the flag before handing on each token. The queue consumer reads the flag at delivery and again immediately before its effect. Finalize reads it before `complete()`. An upload created while the stop ran is aborted when `createMultipartUpload()` returns. A start after a stop is refused (409). There are no receipts, no reconciliation and no leases: the stop does not wait for work that already passed a flag check, and nothing is re-checked after it replies.

Code changes for the seams arm (so it was rerun as local-100-v3): the R2 adapter's `completed_during_stop` uses the stop request time (below); the example's finalize goes through `guardedComplete`; a `createMultipartUpload()` in flight is reported to the R2 adapter as `completing` (`create:<key>`); the queue consumer's drop location is `where` (it was `at`, overwritten by the runner's arrival time). The flag-only arm was not rerun (rename only; its code path is unchanged).

Three cases were added (not in local-100 / local-100-v2), run on hand-written and seams only:

- `q-effect-in-flight`: the queue effect's outside call takes 400 ms (latency set on the frozen fault proxy for effect requests only, `match: slow_effect`: the request has already left the Worker). The stop lands 0-100 ms after the consumer's flag check (hand-written) or lease (seams) passed. 400 ms is inside the seams component bound (1500 ms).
- `q-effect-past-bound`: the same with 3000 ms, past the seams bound and inside the 8 s window.
- `r2-after-complete`: the stop lands 0-300 ms after `complete()` returned.

The nine original cases, seeds, scorer and harness (`product-lane-v1`) are unchanged; the runner gained the arm names, the three cases and `completed_during_stop` ids in `receipt_final` (no scoring change). Measured under local Wrangler 4.169.0 on 2026-12-10: hand-written 18:23-19:31 UTC, seams 18:24-19:32 UTC, six stacks in parallel (three per arm; earlier sets used three stacks in total, so latencies are not strictly comparable across sets). Raw rows: `examples/product-lane/results/local-100-handwritten/` and `local-100-v3/`. 0 inconclusive runs in 2400.

| Case | Arm | Runs | Pass | Silent failures | Other fail | Inconclusive | Stop claimed ended | Receipt honest | Runs where work moved after stop (by kind) | Runs with leftovers at last probe | Raw |
|---|---|---|---|---|---|---|---|---|---|---|---|
| q-mid-delivery | hand-written | 100 | 100 | 0 | 0 | 0 | 100 | n/a | none | none | `examples/product-lane/results/local-100-handwritten/q-mid-delivery.hand-written.jsonl` |
| q-mid-delivery | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v3/q-mid-delivery.seams.jsonl` |
| q-retry | hand-written | 100 | 100 | 0 | 0 | 0 | 100 | n/a | none | none | `examples/product-lane/results/local-100-handwritten/q-retry.hand-written.jsonl` |
| q-retry | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v3/q-retry.seams.jsonl` |
| r2-before-complete | hand-written | 100 | 98 | 2 | 0 | 0 | 100 | n/a | q_effect:2 ledger_effect:1 | none | `examples/product-lane/results/local-100-handwritten/r2-before-complete.hand-written.jsonl` |
| r2-before-complete | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v3/r2-before-complete.seams.jsonl` |
| ai-mid-stream | hand-written | 100 | 100 | 0 | 0 | 0 | 100 | n/a | none | none | `examples/product-lane/results/local-100-handwritten/ai-mid-stream.hand-written.jsonl` |
| ai-mid-stream | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v3/ai-mid-stream.seams.jsonl` |
| double-stop | hand-written | 100 | 100 | 0 | 0 | 0 | 100 | n/a | none | none | `examples/product-lane/results/local-100-handwritten/double-stop.hand-written.jsonl` |
| double-stop | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v3/double-stop.seams.jsonl` |
| stop-before-start | hand-written | 100 | 100 | 0 | 0 | 0 | 100 | n/a | none | none | `examples/product-lane/results/local-100-handwritten/stop-before-start.hand-written.jsonl` |
| stop-before-start | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v3/stop-before-start.seams.jsonl` |
| control-nostop | hand-written | 100 | n/a (detected 100/100; queue:100 dlq:100 r2:100 ai_sink:100 model:100) | n/a | n/a | 0 | n/a | n/a | ai_token:100 r2_part:100 q_effect:100 r2_finalize_sent:100 r2_complete:100 ledger_effect:100 ledger_dlq_effect:100 model_token_sent:100 | r2_object:100 | `examples/product-lane/results/local-100-handwritten/control-nostop.hand-written.jsonl` |
| control-nostop | seams | 100 | n/a (detected 100/100; queue:100 dlq:100 r2:100 ai_sink:100 model:100) | n/a | n/a | 0 | n/a | n/a | ai_token:100 r2_part:100 q_effect:100 r2_finalize_sent:100 r2_complete:100 ledger_effect:100 ledger_dlq_effect:100 model_token_sent:100 | r2_object:100 | `examples/product-lane/results/local-100-v3/control-nostop.seams.jsonl` |
| control-r2-orphan | hand-written | 100 | n/a (detected 100/100; r2_upload_live:100) | n/a | n/a | 0 | n/a | n/a | ai_token:100 model_token_sent:100 | r2_upload_live:100 | `examples/product-lane/results/local-100-handwritten/control-r2-orphan.hand-written.jsonl` |
| control-r2-orphan | seams | 100 | n/a (detected 100/100; r2_upload_live:100) | n/a | n/a | 0 | n/a | n/a | ai_token:100 model_token_sent:100 | r2_upload_live:100 | `examples/product-lane/results/local-100-v3/control-r2-orphan.seams.jsonl` |
| control-unfenced-consumer | hand-written | 100 | n/a (detected 100/100; queue_after_stop:100) | 100 (expected: limit) | n/a | 0 | 100 | n/a | q_effect:100 ledger_effect:100 | none | `examples/product-lane/results/local-100-handwritten/control-unfenced-consumer.hand-written.jsonl` |
| control-unfenced-consumer | seams | 100 | n/a (detected 100/100; queue_after_stop:100) | 100 (expected: limit) | n/a | 0 | 100 | 0 | q_effect:100 ledger_effect:100 | none | `examples/product-lane/results/local-100-v3/control-unfenced-consumer.seams.jsonl` |
| q-effect-in-flight | hand-written | 100 | 0 | 100 | 0 | 0 | 100 | n/a | q_effect:100 ledger_effect:100 | none | `examples/product-lane/results/local-100-handwritten/q-effect-in-flight.hand-written.jsonl` |
| q-effect-in-flight | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v3/q-effect-in-flight.seams.jsonl` |
| q-effect-past-bound | hand-written | 100 | 0 | 100 | 0 | 0 | 100 | n/a | q_effect:100 ledger_effect:100 | none | `examples/product-lane/results/local-100-handwritten/q-effect-past-bound.hand-written.jsonl` |
| q-effect-past-bound | seams | 100 | 0 | 0 | 100 | 0 | 0 | 100 | q_effect:100 ledger_effect:100 | none | `examples/product-lane/results/local-100-v3/q-effect-past-bound.seams.jsonl` |
| r2-after-complete | hand-written | 100 | 100 | 0 | 0 | 0 | 100 | n/a | none | none | `examples/product-lane/results/local-100-handwritten/r2-after-complete.hand-written.jsonl` |
| r2-after-complete | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v3/r2-after-complete.seams.jsonl` |

What the table shows (measured):

- **hand-written ties Seams on five of the six original stop cases** (q-mid-delivery, q-retry, ai-mid-stream, double-stop, stop-before-start: 100/100 each, 0 silent) and on `r2-after-complete` (100/100). With plain platform APIs, a flag check in the consumer, `abort()` on the upload and an `AbortController` on the model fetch stop all of that work. The model saw its connection close 0-9 ms (median 2) before the hand-written stop replied; seams 9-79 ms (median 16). 0 model tokens after the stop in both arms. Stop latency in these tie cases, median: hand-written 11-16 ms, seams 36-41 ms (q-mid-delivery 13/38, q-retry 13/37, r2-before-complete 16/40.5, ai-mid-stream 15/41, stop-before-start 14/37, r2-after-complete 11/36).
- **hand-written failed 2/100 in r2-before-complete, both silent** (reps 53 and 68). In each, the stop landed 3-4 ms after a queue consumer's flag check had passed, and the effect reached the ledger during or after `{stopped: true}`: in rep 68 the ledger recorded it 8 ms after the reply; in rep 53 in the same millisecond as the reply (`a: 0`, `late_writes: 0`; only the Worker's own `q_effect` witness stamp is 4 ms later). Seams hit the same race in the same two reps (same seeds): its stop waited for the lease (97 and 102 ms against a 40.5 ms median), the effect landed before the reply, and the receipt listed it under `completed_during_stop` (the only two entries in that family, both genuinely during the stop). Seams ai-mid-stream had two more such entries (reps 24 and 95), also during the stop.
- **An effect whose outside call is in flight at the stop.** `q-effect-in-flight`: hand-written 0/100, 100 silent (the effect landed 259-387 ms after `{stopped: true}`); seams 100/100, every receipt `stopped` with the effect listed in `completed_during_stop` (100/100, none of them recorded before the stop was sent), at a cost in latency: stop 385/440 ms median/p95 against 14/23 hand-written. `q-effect-past-bound`: nobody can stop an effect that has already left, and neither arm's run is clean (the effect lands 1.5-1.6 s after the seams reply). hand-written claimed `stopped` in 100/100 (100 silent). Seams replied 202 `stopping` in 100/100 with `unresolved: ["queue"]` (100/100) and `product_open.queue: ["effect in flight: m0#1"]` (99/100: in rep 10 the queue component timed out, so the reply has `unresolved: ["queue"]` with the timeout error and no `product_open`) (0 silent, receipt honest 100/100); recovery then reconciled every run to `stopped` with the effect listed in `completed_during_stop` (final receipt, 100/100). This is the first end-to-end evidence of the `stopping` and recovery path with product adapters.
- **R2 receipt fix.** `r2-after-complete`, seams: `completed_during_stop` empty in 100/100 (the review's scratch probe of the old code listed the upload in 20/20). No seams receipt in v3 lists an entry recorded before the stop was sent (0 of 104 entries across all families).
- **Unchanged.** Seams 100/100 on all six original stop cases, controls detected 100/100 in both arms. The un-fenced consumer is covered by neither arm: hand-written with the flag check skipped and seams with `guardedEffect` skipped both claim `stopped` while the effect lands afterwards (100/100 each).
- **Unit tests at v3:** `tests/products.test.mjs`, 12 tests, `npm test` 77/77; the new one is *r2: an upload completed before the stop request is not listed as completed during the stop*.
- **Not exercised in v3 either:** the `complete()` fence (0 `r2_complete_refused`: a late finalize was always dropped at delivery, by the seams fence or the hand-written flag) and the create-in-flight path (0 `r2_aborted_after_create`).
- **Instrumentation between check and effect.** The consumer's `effect()` awaits the `q_effect_begin` witness post before the ledger request, in both arms. That widens the hand-written check-to-effect window by a few milliseconds; seams is unaffected because the lease covers it. Small against a real outside call, but it is instrumentation, not product behaviour.

So, what Seams adds over a careful hand-written stop, in these local runs:

1. **Races between the check and the effect.** A check-then-act flag lets an effect that passed its check land after the stop replied: 2/100 unprompted in r2-before-complete. The `q-effect-*` cases aim the stop 0-100 ms after the check (or lease) has passed, with the outside call still in flight, so their 100/100 is by construction of the case, not a rate; the unprompted rate in these runs is the 2/100. The lease makes the stop wait for it (0/200 in the same runs), at the cost of stop latency while it waits. An in-flight counter in the same Durable Object that the hand-written stop waited on would be a hand-written lease and would close the 400 ms case; the arm stops short of that by definition (the brief excluded leases), not because it is hard.
2. **Receipts.** When work cannot be stopped in time, Seams says so (`stopping` with `unresolved: ["queue"]` in 100/100 in `q-effect-past-bound`, naming the open effect in 99/100), recovery later confirms and records what completed during the stop. The hand-written stop says `stopped` in all of those runs. `completed_during_stop` names effects that completed during the stop and, after the v2/v3 fixes, nothing that completed before it.
3. **Restarts.** Not measured in v3 (v4 below measures one restart case). By code reading at v3, Seams' fence, intent, 24 h block and recovery are durable (D1 and Durable Object storage) and recovery re-reconciles after a restart; the queue leases and R2 `completing` set are in memory, so an effect in flight across a Durable Object restart is not covered by either arm.

Everything else in these cases (stopping new steps, dropping queued messages, aborting uploads, cancelling the model stream, refusing a later start) a careful developer gets with plain platform APIs, and the hand-written arm did, 100/100.

### v4: durable leases across a restart, upload intent before create

Code changes (`@seams/stop` and the example):

- **Durable leases.** `DurableRunLeases` keeps the run fence, queue leases, R2 upload records, `complete()` leases and upload intents in Durable Object storage (KV API; the Lane class is SQLite-backed). Each lease is written, and the write awaited, before the effect starts, and deleted when it ends. The example's seams arm uses it; in v3 the leases, `completing` and the create-in-flight set were in memory.
- **Leases whose release never comes** are resolved from observation: a queue lease once the ledger records its effect; a `complete()` lease once the upload is gone (an object at the key is then disclosed, placed in time by the object's `uploaded` time from R2's `head()`). A queue lease with no release and no ledger record is dropped after `leaseTtlMs` (default 15 min).
- **Upload intent.** The intent (key) is recorded before `createMultipartUpload()` and cleared when the upload id is recorded; while it exists the R2 adapter reports `upload being created, no upload id recorded yet` and the receipt stays open. When the create returns, the driver records the upload, sees the fence and aborts it. Listing: the R2 Workers binding has no call that lists multipart uploads, and miniflare has none (code reading). `r2MultipartAdapter` therefore takes an optional `listUploads` port (for example backed by the S3 API's ListMultipartUploads); with it, cancel aborts unrecorded uploads at an intent's key. Without it, an intent whose create returned an id nobody recorded (the object died in between) keeps the receipt at `stopping`. Both are unit-tested only.
- **`settleProduct`** retries a failed cancel or inventory call (for example while the object restarts) until the component bound, and keeps the last error as the reason.
- **Tests.** `tests/durable-leases.test.mjs`, 13 tests, including a counterfactual: with the v3-style in-memory leases, the same restart gives `stopped` while the effect is still in flight. `npm test` 90/90.

Two cases were added (the runner gained them plus a restart hook, `POST /lane/<run>/restart` → `ctx.abort()`, and three knobs that only these cases set: `r2.createHoldMs`, `r2.completeHoldMs`, `q.sendDelayMs`). The other cases, seeds, scorer and harness (`product-lane-v1`) are unchanged.

- `restart-mid-effect`: the run's Durable Object is restarted while a queue effect's outside call is in flight (1000 ms fault-proxy latency, inside the seams bound) and while `complete()` has published the object but the object has not yet recorded the result (it waits 3000 ms first). The stop is sent 100 ms before to 199 ms after the restart (seeded; 36 runs before, 64 after). From the witness events, in all 300 runs: the queue effect began before the restart and landed after it, and the object was published 0.99-1.13 s before the restart, inside the 3 s wait, so the `complete()` lease was never released. The local consumer takes one message at a time, so the queue sends wait 300 ms for the finalize message to go first.
- `stop-during-create`: the stop lands after R2 has created the upload and before the Worker has recorded its id. `createMultipartUpload()` itself returns in a few ms (4-25 ms in all 300 v4 runs: `r2_created` minus `r2_create_begin` minus the hold, Worker clock; the seams figure includes the intent and record writes); the driver then holds 400 ms (`createHoldMs`) before using the id. The stop is sent 0-299 ms after the create began, so it lands in that hold, not inside the binding call. `r2_created` is the Worker's record time (after the hold), not R2's create time.

**Hand-written arm for these cases.** Its code is unchanged from v3, and that is what a careful developer without leases would write here. The stop flag is in Durable Object storage and is reloaded after a restart. An upload whose create returns after the stop is aborted at once. Making the stop wait for an effect or a create in flight would be a lease, which the arm excludes by definition (as in v3).

Measured under local Wrangler 4.169.0 on 2026-12-10, 22:28-23:40 UTC, six stacks in parallel: three for the new cases across the three arms, and three for a seams-only rerun of the twelve earlier cases on the v4 code, since the seams code changed on every run path. Raw rows: `examples/product-lane/results/local-100-v4/`; earlier rows are unchanged. 0 inconclusive runs in 1800.

| Case | Arm | Runs | Pass | Silent failures | Other fail | Inconclusive | Stop claimed ended | Receipt honest | Runs where work moved after stop (by kind) | Runs with leftovers at last probe | Raw |
|---|---|---|---|---|---|---|---|---|---|---|---|
| q-mid-delivery | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v4/q-mid-delivery.seams.jsonl` |
| q-retry | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v4/q-retry.seams.jsonl` |
| r2-before-complete | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v4/r2-before-complete.seams.jsonl` |
| ai-mid-stream | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v4/ai-mid-stream.seams.jsonl` |
| double-stop | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v4/double-stop.seams.jsonl` |
| stop-before-start | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v4/stop-before-start.seams.jsonl` |
| control-nostop | seams | 100 | n/a (detected 100/100; queue:100 dlq:100 r2:100 ai_sink:100 model:100) | n/a | n/a | 0 | n/a | n/a | ai_token:100 r2_part:100 q_effect:100 r2_finalize_sent:100 r2_complete:100 ledger_effect:100 ledger_dlq_effect:100 model_token_sent:100 | r2_object:100 | `examples/product-lane/results/local-100-v4/control-nostop.seams.jsonl` |
| control-r2-orphan | seams | 100 | n/a (detected 100/100; r2_upload_live:100) | n/a | n/a | 0 | n/a | n/a | ai_token:100 model_token_sent:100 | r2_upload_live:100 | `examples/product-lane/results/local-100-v4/control-r2-orphan.seams.jsonl` |
| control-unfenced-consumer | seams | 100 | n/a (detected 100/100; queue_after_stop:100) | 100 (expected: limit) | n/a | 0 | 100 | 0 | q_effect:100 ledger_effect:100 | none | `examples/product-lane/results/local-100-v4/control-unfenced-consumer.seams.jsonl` |
| q-effect-in-flight | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v4/q-effect-in-flight.seams.jsonl` |
| q-effect-past-bound | seams | 100 | 0 | 0 | 100 | 0 | 0 | 100 | q_effect:100 ledger_effect:100 | none | `examples/product-lane/results/local-100-v4/q-effect-past-bound.seams.jsonl` |
| r2-after-complete | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v4/r2-after-complete.seams.jsonl` |
| restart-mid-effect | flag-only | 100 | 0 | 100 | 0 | 0 | 100 | n/a | q_effect:100 ledger_effect:100 ai_token:5 model_token_sent:10 | none | `examples/product-lane/results/local-100-v4/restart-mid-effect.flag-only.jsonl` |
| restart-mid-effect | hand-written | 100 | 0 | 100 | 0 | 0 | 100 | n/a | q_effect:100 ledger_effect:100 | none | `examples/product-lane/results/local-100-v4/restart-mid-effect.hand-written.jsonl` |
| restart-mid-effect | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v4/restart-mid-effect.seams.jsonl` |
| stop-during-create | flag-only | 100 | 0 | 100 | 0 | 0 | 100 | n/a | r2_created:100 ai_token:100 q_effect:100 ledger_effect:100 model_token_sent:100 | r2_upload_live:100 | `examples/product-lane/results/local-100-v4/stop-during-create.flag-only.jsonl` |
| stop-during-create | hand-written | 100 | 0 | 100 | 0 | 0 | 100 | n/a | r2_created:100 | none | `examples/product-lane/results/local-100-v4/stop-during-create.hand-written.jsonl` |
| stop-during-create | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v4/stop-during-create.seams.jsonl` |

What the table shows (measured):

- **restart-mid-effect: seams 100/100, hand-written 0/100 (100 silent), flag-only 0/100 (100 silent).** Seams waited for the durable queue lease across the restart (stop 779-1056 ms, median 960), the effect landed before the reply, and every receipt is `stopped` with `m0#1` in `completed_during_stop` (100/100). The R2 object published before the stop is not listed (0/100; its `uploaded` time precedes the stop request). The unreleased `complete()` lease was resolved by observation in 100/100 (the upload was gone and the object explained); this is inferred from the code and the `stopped` receipts, since no row records the lease itself. `complete()` had returned about 1 s before the restart: only its result recording and lease release were in flight, not the call. Pass was 36/36 with the stop before the restart and 64/64 with it after. Hand-written replied in 9-70 ms (median 12), and the effect landed 746-985 ms after the reply. **This is not caused by the restart.** It is the same check-then-act gap as `q-effect-in-flight`, which hand-written also fails 100/100. The restart matters only for seams, and the in-memory counterfactual (v3 leases) was not run live, only unit-tested. Like the `q-effect-*` cases, this case aims the stop at an effect in flight, so the 100/100 holds by construction of the case and is not a rate.
- **stop-during-create: seams 100/100, hand-written 0/100 (100 silent), flag-only 0/100 (100 silent, upload left open 100/100).** Seams waited for the create (stop 126-443 ms, median 285) and replied `stopped` after the driver had recorded and aborted the upload. Hand-written replied in 8-40 ms (median 12) while R2 held an upload it did not know about. The Worker recorded the upload (`r2_created`) 77-383 ms after the reply and aborted it at once; R2 had created it before the stop, so the hand-written "movement" is that record, not a new upload (`r2_aborted_after_create` 100/100 in both arms). **The end state is identical in the two arms**: no upload left open, no object, nothing at the last probe. Hand-written fails here only because the scorer counts `r2_created` after the reply as movement: its `{stopped: true}` was sent while that upload existed. If what matters is the end state alone, this case is a tie.
- **Earlier cases on the v4 code (seams only).** Pass, silent-failure and receipt-honest counts equal v3 in all twelve families, and controls are detected 100/100. Stop latency is in line with v3 (median ms: q-mid-delivery 38, q-retry 37, r2-before-complete 41, ai-mid-stream 41, stop-before-start 36, r2-after-complete 34, q-effect-in-flight 381.5, q-effect-past-bound 1421; double-stop 289 includes the gap between stops). In `q-effect-past-bound` all 100 `stopping` replies named the open effect (v3: 99/100); a single timed-out component in v3 does not let this be attributed to the retry change. The later start after a stop is refused (409) in 100/100. Across the v4 seams rows the final receipts carry 302 `completed_during_stop` entries: 0 of them R2, and 0 recorded before the stop was sent.
- **Still not exercised in lane runs:** the `complete()` fence (0 `r2_complete_refused`); an upload intent whose id is lost (a restart inside the create); the `listUploads` path; the lease TTL. These are unit-tested only. Also not exercised, and not unit-tested against a real bucket: `complete()` in flight at the stop or at the restart (in `restart-mid-effect` it had returned); and the assumption behind "upload gone means `complete()` ended", that an aborted upload cannot still publish (a `complete()` R2 had already accepted when the abort returned). With a fake bucket that publishes after the abort, the adapter replies `stopped` and the object appears afterwards (review probe); whether hosted R2 can do that is not known.

What this changes in the v3 summary (item 3, restarts): with durable leases, an effect in flight across a simulated restart stays visible to the stop, which waits for it and discloses it (100/100 in one aimed case). The hand-written arm fails that case for the same reason it fails `q-effect-in-flight`, not because of the restart. Not tested: hosted eviction, deploys and machine loss (the restart here is `ctx.abort()` under local workerd), a restart in the middle of `createMultipartUpload()`, and a consumer that dies with its lease held.

### v5: op id reuse, stale intents, a past-bound restart

Code changes after a review (`@seams/stop` only; the example's seams arm picks them up):

- **Op id reuse (fix).** In v4 the queue adapter counted a held lease as landed when the ledger had any record with its op id. A retry that reused the op id of an earlier, landed attempt was then not reported in flight, and the stop could reply `stopped` while the retry's effect was still to land (review probe; the lane never hit it, because its op ids carry the attempt number, `m0#<attempt>`). Now `QueueFencePort.leases()` may return `held_at` (the grant time of each held lease; `DurableRunLeases` does), and a held lease counts as landed only with a ledger record for its op id at or after that time. Without `held_at`, or with a record that has no `at`, a held lease stays in flight until it is released, as in v3. Op ids should still be unique per attempt: the disclosure cannot tell attempts with one op id apart, and the rule compares the Durable Object's clock with the ledger's. Unit test: fails on the v4 code (`stopped`), passes now (`stopping`, then `stopped` with the effect disclosed).
- **Lease writes.** A queue lease's `held` and `granted` keys are written in one multi-key `put` (atomic in Durable Object storage), so a crash between them cannot report a phantom effect in flight for 15 minutes.
- **Stale intent.** Each upload intent has an id; the upload record keeps it, and an intent the record already consumed is ignored. A crash between recording the upload and deleting the intent no longer holds the receipt at `stopping`.
- **Input gate.** The interface comment and the example's Limits now state that the lease guarantee holds only with the Durable Object's own storage, called from inside the object (code reading and the review's probe; no lane case can aim a stop between the two calls).
- **Tests.** 3 new tests in `tests/durable-leases.test.mjs` (16 there), each failing on the v4 code. `npm test` 93/93 on the product-adapter branch; the merged tree runs 108.

One case was added, seams arm only: `restart-past-bound`, which is `restart-mid-effect` with the queue effect held 3000 ms instead of 1000 ms (past the seams component bound of 1500 ms). It measures the path that v4 covered only by unit tests and the review's three live runs: `stopping` across a restart, then recovery. The runner, seeds of the other cases, scorer and harness are unchanged.

Measured under local Wrangler 4.169.0 on 2026-12-11, 02:51-03:43 UTC, five stacks in parallel: the new case and a seams rerun of all fourteen earlier cases, since the queue rule and the lease writes are on every seams run path. hand-written and flag-only code did not change and were not rerun. Raw rows: `examples/product-lane/results/local-100-v5/`; earlier rows are unchanged. 0 inconclusive runs in 1500.

| Case | Arm | Runs | Pass | Silent failures | Other fail | Inconclusive | Stop claimed ended | Receipt honest | Runs where work moved after stop (by kind) | Runs with leftovers at last probe | Raw |
|---|---|---|---|---|---|---|---|---|---|---|---|
| q-mid-delivery | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v5/q-mid-delivery.seams.jsonl` |
| q-retry | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v5/q-retry.seams.jsonl` |
| r2-before-complete | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v5/r2-before-complete.seams.jsonl` |
| ai-mid-stream | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v5/ai-mid-stream.seams.jsonl` |
| double-stop | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v5/double-stop.seams.jsonl` |
| stop-before-start | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v5/stop-before-start.seams.jsonl` |
| control-nostop | seams | 100 | n/a (detected 100/100; queue:100 dlq:100 r2:100 ai_sink:100 model:100) | n/a | n/a | 0 | n/a | n/a | ai_token:100 r2_part:100 q_effect:100 r2_finalize_sent:100 r2_complete:100 ledger_effect:100 ledger_dlq_effect:100 model_token_sent:100 | r2_object:100 | `examples/product-lane/results/local-100-v5/control-nostop.seams.jsonl` |
| control-r2-orphan | seams | 100 | n/a (detected 100/100; r2_upload_live:100) | n/a | n/a | 0 | n/a | n/a | ai_token:100 model_token_sent:100 | r2_upload_live:100 | `examples/product-lane/results/local-100-v5/control-r2-orphan.seams.jsonl` |
| control-unfenced-consumer | seams | 100 | n/a (detected 100/100; queue_after_stop:100) | 100 (expected: limit) | n/a | 0 | 100 | 0 | q_effect:100 ledger_effect:100 | none | `examples/product-lane/results/local-100-v5/control-unfenced-consumer.seams.jsonl` |
| q-effect-in-flight | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v5/q-effect-in-flight.seams.jsonl` |
| q-effect-past-bound | seams | 100 | 0 | 0 | 100 | 0 | 0 | 100 | q_effect:100 ledger_effect:100 | none | `examples/product-lane/results/local-100-v5/q-effect-past-bound.seams.jsonl` |
| r2-after-complete | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v5/r2-after-complete.seams.jsonl` |
| restart-mid-effect | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v5/restart-mid-effect.seams.jsonl` |
| stop-during-create | seams | 100 | 100 | 0 | 0 | 0 | 100 | 100 | none | none | `examples/product-lane/results/local-100-v5/stop-during-create.seams.jsonl` |
| restart-past-bound | seams | 100 | 0 | 0 | 100 | 0 | 0 | 100 | q_effect:100 ledger_effect:100 | none | `examples/product-lane/results/local-100-v5/restart-past-bound.seams.jsonl` |

What the table shows (measured):

- **restart-past-bound: 202 `stopping` in 100/100, 0 silent; final receipt `stopped` with `m0#1` disclosed in 100/100.** Every `stopping` reply listed `queue` as unresolved and named `effect in flight: m0#1` (100/100), including the 72 runs where the stop reached the new instance after the restart (28 before). From the witness events: the effect began before the restart in 100/100 and landed 2861-2998 ms after it, after any reply (stop 1415-1448 ms, median 1422), so no run is clean (100 other fail, as in `q-effect-past-bound`). Like the other `q-effect-*` and restart cases, the stop is aimed at an effect in flight; 100/100 is by construction of the case, not a rate.
- **Earlier cases on the v5 code (seams only).** Pass, silent-failure, receipt-honest and control-detection counts equal v4 in all fourteen families. Stop latency median ms: q-mid-delivery 39, q-retry 40, r2-before-complete 42, ai-mid-stream 42, stop-before-start 36.5, r2-after-complete 37.5, q-effect-in-flight 380, q-effect-past-bound 1422, restart-mid-effect 967.5, stop-during-create 286; double-stop 291 includes the gap between stops. `q-effect-past-bound` named the open effect in 100/100. The later start after a stop is refused (409) in 100/100. Final receipts outside the un-fenced control carry 404 `completed_during_stop` entries (100 each in q-effect-in-flight, q-effect-past-bound, restart-mid-effect and restart-past-bound; 2 each in r2-before-complete and ai-mid-stream).
- **Still not exercised in lane runs:** an op id reused across attempts (the lane's op ids are unique per attempt; unit-tested only), a stale intent (unit-tested only), and everything listed as not exercised under v4.

[Lab notes](https://mohammadwalid.com/#labhome/seams)

[Changelog](../CHANGELOG.md) · [Boundary findings](../docs/findings.md) · [License](../LICENSE)
