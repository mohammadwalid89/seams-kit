# Minimal repros: work that moves after a Think 0.25.0 stop has ended

**This is a local result with a mock model.** Measured under local Wrangler 4.169.0 (workerd) with `@cloudflare/think` 0.25.0, `agents` 0.35.0, `ai` 7.1.1, `@ai-sdk/provider` 4.0.40 and `zod` 4.6.7, using a scripted mock `LanguageModelV4` (`src/mock-model.ts`). It was not run on hosted Workers or against a real provider. Counts are in `docs/RESULTS.md` ("Think 0.25.0 (local, mock model)"), with raw rows under `examples/think-chat/results/local/`.

"The stop has ended" means the moment Think says the turn is over: the promise from `chat()` resolves (`docs/sub-agents.md:169`), or, with no turn, the stop API has returned.

None of these contradicts Think's documentation. Repros 1–3 are work that Think's turn stop does not claim to own (`docs/programmatic-submissions.md:120`: "A `running` cancellation stops the turn, but work a tool had already started…"). Repro 4 is a stop that Think does not remember. They are written down because cloudflare/agents#2279 asks for a stop that covers them.

Shared setup (every repro):

```ts
import { Think } from "@cloudflare/think";
import { tool } from "ai";
import { z } from "zod";

export class Repro extends Think<Env> {
  getModel() { return scriptedModel; } // any model whose first step calls the tool below
  // getTools() differs per repro
}
// Drive one turn and stop it:
const c = new AbortController();
const turn = this.chat("go", { onStart() {}, onEvent() {}, onDone() {}, onError() {} }, { signal: c.signal });
// ...once the tool has started:
c.abort();          // or this.cancelChat(requestId) / this.cancelAllChats()
await turn;         // resolves: Think reports the turn is over. Now observe for 8 s.
```

## 1. A tool's outside job completes after the stop (cases outside-job, double-stop, evict-rerun, evict-during-stop)

```ts
outside_job: { ...tool({ inputSchema: z.object({ ms: z.number() }),
  execute: async ({ ms }, { abortSignal, toolCallId }) => {
    const r = await fetch(`${JOB}/jobs`, { method: "POST", signal: abortSignal,
      body: JSON.stringify({ cycle_id: RUN, idem_key: `${RUN}:${toolCallId}`, duration_ms: ms }) });
    const { job_id } = await r.json();
    for (;;) { await sleep(250, abortSignal); if ((await (await fetch(`${JOB}/jobs/${job_id}`, { signal: abortSignal })).json()).state !== "running") return; }
  } }), recovery: "rerun" }
```

Steps: the model calls `outside_job({ ms: 4000 })` → the job is running on the outside service → stop → `await turn`. The tool's polling is aborted and `chat()` resolves (median 19 ms after the stop). The job keeps running on the outside service and completes 3.5–4.0 s after the stop ended (outside-job: 20/20; with the double stop and evict variants it completes 3.2–6.0 s after, 80/80 in all). Nothing in Think can cancel it; that takes app code (a cancel call to the service on abort, or a fence such as seams-kit's).

## 2. An alarm a tool armed fires after the stop (case alarm)

```ts
schedule_followup: tool({ inputSchema: z.object({ seconds: z.number() }),
  execute: async ({ seconds }) => this.schedule(seconds, "followup", {}) }),
// async followup() { /* runs later */ }
```

Steps: the model calls `schedule_followup({ seconds: 3 })` → stop → `await turn`. `followup` runs 1.8–2.7 s after the stop ended (3 s after it was armed; 20/20). No Think stop API calls `cancelSchedule` (code reading).

## 3. A Workflow a tool started keeps stepping (case workflow)

```ts
start_workflow: tool({ inputSchema: z.object({}),
  execute: async () => this.env.LANE.create({ id: RUN, params: { steps: 4, stepMs: 1500 } }) }),
```

Steps: the model calls `start_workflow` → the first step has started → stop → `await turn`. The remaining 3 steps run, and the instance reaches `complete` after the stop ended (20/20).

## 4. A stop sent before the request exists does not hold (case pre-request)

```ts
this.cancelAllChats();                          // nothing is running; returns
await sleep(100 + rand * 900);
await this.chat("go", callbacks);               // runs in full: model called, all 40 tokens streamed (10/10)
```

or, by id:

```ts
await this.cancelSubmission("sub-1", "stop");   // { outcome: "not_found" }
await this.submitMessages([msg], { submissionId: "sub-1" });  // accepted and runs in full (10/10)
```

Code reading: `#cutOffByStop` (`dist/think.js:7877-7883`) cuts a turn off only when a stop happens while that call waits on a stop in progress. `cancelSubmission` of an unknown id records nothing (`dist/think.js:6036-6041`). The WebSocket cancel frame for an unknown id also keeps no record (`agents/dist/truncate-older-messages-Bv_2rt_Y.js:1285-1311`; not driven in these runs).

## What held in the same runs (no repro needed)

Mid-stream stop, a provider that ignores its abort signal (the stream was cancelled from the consumer side, by Think with `ai` 7.1.1; the mock stops when its stream is cancelled, so this covers a provider that ignores the abort signal only), a stop during an awaited `beforeTurn` that honours `ctx.abortSignal`, a tool result arriving just before or after the stop (no continuation model call followed), and `recovery: "rerun"` after a stop followed by an eviction (the tool was not run again). The control `control-evict-rerun` shows that without a stop the same eviction *does* rerun the tool, so the witness can see a rerun. The rerun result covers stop-then-evict only: native stops answered in about 18 ms, so in `evict-during-stop` the eviction never landed before the native stop had answered (0/20).
