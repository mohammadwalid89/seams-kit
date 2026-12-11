# @seams/think

A stop for [`@cloudflare/think`](https://www.npmjs.com/package/@cloudflare/think) 0.25.0 agents that also covers the work their tools start: outside jobs, schedules/alarms and Workflows. It uses Think's public API and [`@seams/stop`](../stop/). Everything is kept in the agent's own SQLite.

## Install

A workspace package in this repo (`"@seams/think": "0.0.0"`, built by `npm run build`). It needs `@seams/stop`, plus `@cloudflare/think` 0.25.x in your Worker. `@cloudflare/think` is an optional peer dependency (`>=0.25.0 <0.26.0`): the package never imports it and types the agent structurally, and this repo installs Think only under `examples/think-chat`.

## Usage

```ts
import { withSeams, registerEffect, requestStop } from '@seams/think';
export const MyAgent = withSeams(class extends Think<Env> {
  async startJob(ms: number) {
    const e = registerEffect(this, { kind: 'outside' });          // recorded before the job starts; throws StoppedError once stopped
    await fetch(`${this.env.JOB_SERVER}/jobs`, { method: 'POST', body: JSON.stringify({ cycle_id: e.key, duration_ms: ms }) });
  }
}, env => ({ outside: { base: env.JOB_SERVER, secret: env.JOB_SECRET } }));
// start a turn under your own id:   await agent.seamsChat(id, message, callback)   or   agent.seamsSubmit(id, messages)
// stop it from the Worker:          const receipt = await requestStop(() => getAgentByName(env.MY_AGENT, name), id)
```

`receipt.verdict` is `stopped`, `stopping` (map to HTTP 202), `no_run_yet` or `already_finished`, with `completed_during_stop`, `unresolved` and per-component results, as in `@seams/stop`.

What `stopThink(agent, id)` (behind `seamsStop`) does, in order:

1. Records the stop and fences `id` in the agent's SQLite. If `id` is Think's `activeTurn.requestId` for a turn the package has no row for (the WebSocket path, `runTurn`, plain `chat()`, no effect registered yet), the turn is recorded first, so it is stopped, not blocked. A later `seamsChat`/`seamsSubmit` with that id, a model call, a tool's `registerEffect` or a recovered turn for it is refused. An id with no turn yet is blocked for 24 hours (`no_run_yet`). A durable retry is armed with `agent.schedule()`.
2. Calls Think's own `chat()` signal and `cancelChat(requestId)`, or `cancelSubmission(id)`, and cancels the turn's live model stream.
3. Reconciles every effect registered for the id through `@seams/stop`: schedules are cancelled, Workflow instances terminated (one whose `create()` is still in flight is waited for), outside keys fenced and cancelled with `outsideService`.
4. Returns the receipt and saves it (`seamsReceipt(id)`). It answers `stopped` only when the turn is no longer open (for a chat turn: the `chat()` promise settled and Think's `activeTurn` is not that request; for a submission: `inspectSubmission` is not `pending`/`running`) and every registered effect is confirmed. A finished stop marks the turn's row finished.

Lower-level exports: `stopThink`, `registerEffect`, `chatTurn`, `submitTurn`, `guardTurn` (call in `beforeTurn`), `recoveryStopped` (for `onChatRecovery`), `fenceModel`, `retryStops`, `readReceipt`, `isStopped`, `workflowAdapter`, `fencedModel`.

## Limits

- Only effects a tool registers are covered. Work started without `registerEffect` is not seen.
- Tools must register before they start, and report a schedule's id with `started(id)`. A registered schedule or Workflow that never reports a start or end is treated as possibly running for 30 s (`stopping`), and after that as never started. This 30 s rule applies to schedules and Workflows only: outside effects are reconciled by key at the outside service whatever `started()`/`ended()` reported.
- Outside work must use the seams outside protocol (fence plus cancel per key). The default key is the turn id. Ids are single use: a stopped id stays fenced at the outside service.
- `seamsChat` binds Think's request id to your id in `onStart`/`beforeTurn`. A turn started another way (the WebSocket chat path, `runTurn`) can be stopped by Think's request id while it is Think's active turn, or once a tool has called `registerEffect` for it; the stop then calls `cancelChat` (unit tests only; the WebSocket path is not driven by the example runner). A request id that is neither active nor known answers `no_run_yet` and is blocked for 24 h; whether that refuses a later WebSocket turn carrying the same request id (through `guardTurn` in `beforeTurn`) is not tested. Start turns with `seamsChat`/`seamsSubmit` when you need a stop before the request.
- `withSeams` passes Think's recovery context to `recoveryStopped(agent, ctx)`. In Think 0.25.0 its `requestId`/`recoveryRootRequestId` is the interrupted turn's request id (code reading: `think.js`, `onChatRecovery` call in the recovery path), so only a stop of that turn declines recovery; an older stopped turn does not decline an unrelated later one (unit tests). Called without a context, it looks only at the latest turn and ignores stops older than 24 h. In the example's evict cases the agent's own `onChatRecovery` was reached in 100/100 no-stop control runs and in 0/200 stopped runs (measured: `witness` events in `examples/think-chat/results/local-100-pkg/`; after the fix, 100/100 and 0/200 stopped evict-rerun and evict-during-stop runs in `local-100-pkg-v2/`); the events do not record whether Think called recovery at all in the stopped runs. Recovery scoping needs the request id bound to the turn (`seamsChat` does this in `onStart`, `guardTurn` in `beforeTurn`); with the lower-level exports, a turn stopped before its request id was bound is not matched by Think's recovery context (fake-agent probe).
- A tool re-run by Think recovery has no active turn and is attributed to the latest open turn row. If the newest turn was stopped, the re-run is refused (`StoppedError`) even when an older turn row is still open (unit test). Pass `{ agent, id }` to `registerEffect` to name the turn explicitly.
- The stop runs inside the agent. If the agent is evicted mid-stop, `requestStop` retries on a fresh stub, and the scheduled retry finishes the stop after restart. Without `withSeams`, add a `seamsRetryStops` method or call `stopThink` again.
- Model ids passed as strings from `getModel()` are not wrapped. Turn-level fencing then relies on `beforeTurn` and Think's own abort.
- Measured only on Think 0.25.0 / agents 0.35.0 / ai 7.1.1 under local Wrangler with a mock model: [docs/RESULTS.md](../../docs/RESULTS.md#think-adapter-seamsthink).
