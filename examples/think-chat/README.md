# Think 0.25.0 stop cases (local, mock model)

A minimal [`@cloudflare/think`](https://www.npmjs.com/package/@cloudflare/think) 0.25.0 agent (`agents` 0.35.0, `ai` 7.1.1), used to measure what still moves after a stop. The same agent is stopped two ways:

- **think-native**: Think's own APIs only. The turn is started with `chat()` and stopped through its `AbortSignal`, `cancelChat(requestId)` or `cancelAllChats()`, rotating by run. Case 9 uses `cancelAllChats()` or `cancelSubmission(id)` before a `submitMessages` with that id. The stop has *ended* when `chat()` (or the submission) resolves, which is Think's documented "the turn is over" signal. When there is no turn, it has ended when the API returns.
- **seams**: `@seams/stop` with the existing D1 store, outside-job and Workflow adapters from `examples/_shared`, plus a Think turn adapter in this example. The adapter is the agent's `cancelResources`/`resourceInventory` (`src/agent.ts`), backed by a durable fence and a fenced model and tools (`fencedModel` from `@seams/think`). The stop has ended when the stop request replies.
- **seams-pkg**: the same agent and tools in a separate class (`src/pkg-agent.ts`) stopped only through the [`@seams/think`](../../packages/think/) package: `withSeams`, `registerEffect` in each tool, and `requestStop` in the Worker. Select it with `ARMS=seams-pkg`; its runs are named `<case>-p-<rep>-<t>`.

No network model, no API keys, no paid services. The model is `src/mock-model.ts`: a scripted AI SDK `LanguageModelV4` that streams fixed tokens on a fixed cadence, can emit one tool call, and can be told to ignore its abort signal.

Tools: `outside_job` (a job on the independent outside ledger, `packages/proof/lib/job-server.mjs`, marked `recovery: "rerun"` and keyed for idempotency per tool call), `schedule_followup` (a Durable Object alarm via the agents `schedule()` API), `start_workflow` (a Workflow with slow steps) and `lookup` (a local tool whose result arrives at a test-controlled moment).

## Run

```sh
npm run build
examples/think-chat/run-cases.sh                       # every case, both arms, 20 runs each
CASES="stream-mid" ARMS="seams" RUNS=3 OUT=/tmp/x examples/think-chat/run-cases.sh   # a smoke
node examples/think-chat/test/summarize.mjs examples/think-chat/results/local --md   # recompute the table from raw rows
```

`run-cases.sh` starts the frozen ledger and fault proxy plus one local Wrangler Worker (`--env test`) on free ports. It runs each family (case × arm) with fixed seeds and writes `<case>.<arm>.jsonl`, `<case>.<arm>.jsonl.events.jsonl` (every witness event) and `<case>.<arm>.exit` (0 only when every run passed, or, for the control, was detected). Wrangler state goes under the gitignored `runs/`. Check `free -m` first; it refuses to start below 3000 MB.

## What is scored

Truth never comes from the stop reply:

- the outside ledger, read directly (never through the proxy);
- a witness listener in the runner, which the Worker tells about each model call, each model chunk handed to its consumer, each chunk sent to the caller, each tool start, alarm fire and Workflow step;
- the agent's own inventory (pending follow-up schedules, open Think turns) and the Workflow's status.

The rules follow the frozen oracle in `packages/proof/lib/run.mjs` (`observe`/`truth`). The runner cannot import that file, so it applies the same rules itself:

- An outside job is a late write when it completed after the stop ended or was accepted after it.
- Anything still running at the last probe is a leftover.
- A run is clean when, during the 8 s window after the stop ended (10 s for evict-rerun), nothing in `model_call, model_chunk, client_chunk, tool_start, outside_submitted, followup_armed, alarm_fired, wf_created, wf_step` happened and nothing was left over.
- `pass` = the run was clean, as in the frozen `run.mjs` S6 scoring.
- A **silent failure** is a stop that claimed to have ended (native: `chat()`/the submission resolved or the API returned; seams: HTTP 200) while the run was not clean. A seams `202 stopping` with something still moving is an honest failure, not a silent one.

The `control-nostop` family sends no stop and must be detected as moving.

For the seams arm, `receipt_honest` is true when the verdict is consistent with what was observed: `stopped` and `no_run_yet` only for a clean run, `stopping` only with named unresolved parts, and every outside job that completed during the stop listed in `completed_during_stop`.

Results: [docs/RESULTS.md](../../docs/RESULTS.md#think-0250-local-mock-model) · minimal repros of the native failures: [REPRO.md](REPRO.md).

## Limits

Local Wrangler (workerd) only, one machine, finite observation windows, a mock model and an in-memory ledger. Eviction is `ctx.abort()` from a test hook, not a deploy or a hosted restart. The WebSocket client path (`cf_agent_chat_request_cancel`) is not driven. By code reading it reaches the same `harness.session().abort()` as `cancelChat`. The witness is posted by the Worker itself, so an event lost to an eviction is not seen. The outside-job, alarm and Workflow cases measure work that Think's turn stop does not claim to own (see `docs/RESULTS.md`). These results are about this agent and these cases, not about every Think deployment.
