# Product-lane stop cases: Queues, R2 multipart, model calls (local)

One test Worker in which every run uses three Cloudflare products whose work outlives the code that started it:

- **Queues**: two messages per run, each with a consumer effect written to the independent outside ledger (`packages/proof/lib/job-server.mjs`, cycle `<run>:q`). Messages can fail, be retried with a delay and end in a dead-letter queue (`pl-main` → `pl-dlq`, `max_retries: 1`).
- **R2 multipart**: a three-part upload (5 MiB, 5 MiB, a few bytes). `complete()` is run later by a delayed `finalize` queue message, a common way to let completion outlive the request.
- **A streamed model call** outside any Think turn: 40 tokens at 150 ms from a local mock endpoint (`test/mock-model.mjs`). No Workers AI binding, no account, no keys.

The same Worker is stopped three ways:

- **flag-only** (called `platform-only` in `results/local-100`; renamed, same code; the raw rows and file names there keep the old label). The stop is recorded in the run's Durable Object and the driver checks it before each new step (next send, next part, finalize, model call). There is no consumer check, no `abort()` and no stream cancel, so it cannot pass any case in which work is already in flight when the stop lands: it is the "nothing extra" floor, not a fair baseline.
- **hand-written**: what a careful developer writes with plain platform APIs and no Seams (`src/lane.ts`, `src/index.ts`). A durable stop flag in the run's Durable Object. The stop sets the flag, aborts the model fetch (`AbortController`) and calls `abort()` on every open multipart upload, then replies `{stopped: true}`. The token loop checks the flag before handing on each token; the queue consumer reads the flag at delivery and again immediately before its effect; finalize reads it before `complete()`; an upload created while the stop ran is aborted after `createMultipartUpload()` returns; a start after a stop is refused (409). No receipts, no reconciliation, no leases: the stop does not wait for work that has already passed a flag check, and nothing is re-checked after it replies.
- **seams**: `@seams/stop` with the existing D1 store and outside adapter from `examples/_shared`, plus the three product adapters from `packages/stop/src/products.ts`, wired to the run's Durable Object (`src/lane.ts`, `src/seams.ts`). The stop has ended when the stop request replies (200 `stopped`/`no_run_yet`, or 202 `stopping` with what is unresolved).

## The three adapters

Each adapter is inventory / cancel / confirm and is checked by `reconcile()` as one receipt component (`StopEnvironment.products`), so an unconfirmed product keeps the receipt at `stopping` and recovery retries it, like the outside, alarm and Workflow adapters.

| Product | What keeps going without a stop | Cancel | Confirm |
|---|---|---|---|
| Queues (`queueAdapter`, `guardedEffect`) | Sent messages keep being delivered and retried; there is no per-message recall. | Consumer-side fence: the run's Durable Object sets a durable fence; every delivery for a fenced run is acked and dropped before any effect. Effects run only under a lease that is refused once fenced. | No lease in flight, and every effect on the outside ledger for the run (main queue, retries, DLQ) had its lease granted before the fence. |
| R2 multipart (`r2MultipartAdapter`, `guardedComplete`) | An unfinished upload lingers (up to 7 days) and a late `complete()` publishes the object. | Fence `complete()` for the run, then `abort()` every upload the run opened. | No object at the key and the upload is gone (`NoSuchUpload`, probed with a 1-byte part at part number 10000). |
| Model call outside a Think turn (`aiCallAdapter`, `AiCallRegistry`) | The stream keeps producing tokens into whatever consumes them. | Abort the call's signal and cancel the stream from the consumer side. | Model calls fenced and no call still open. "No token after the stop" is checked by the witness, not claimed by the adapter. |

In the lane runs a late finalize message was always dropped by the **queue consumer's** fence check at delivery; the `complete()` fence inside `guardedComplete` (now wired into `Lane.finalize`) refused nothing in any lane run (0 `r2_complete_refused` events in local-100, local-100-v2, local-100-v3, local-100-v4 and local-100-v5). The `complete()` fence is exercised by the unit tests only.

From v4 the seams arm keeps its fence, queue leases, upload records, `complete()` leases and upload intents in the run's Durable Object storage (`DurableRunLeases` from `@seams/stop`). The driver records an intent (the key) before `createMultipartUpload()`, so a stop that lands between the create and the recording of its id sees an upload being created and waits; when the create returns, the driver records the upload, learns the run is fenced and aborts it. (v3 kept the create in flight in memory, reported as `create:<key>` under `completing`; before v3 it was not reported at all.)

**An un-fenced consumer cannot be covered.** A queue consumer that runs its effect without `guardedEffect` (or an equivalent fence check in the same linearizable store) will apply a message that was sent before the stop, on its retry or from the DLQ, after the stop has replied. The adapter cannot recall the message and cannot see the effect until it lands on the ledger. `control-unfenced-consumer` shows this.

Stated plainly: **a consumer that does not call the fence is invisible to the stop.** The stop still replies `stopped`, and the stored receipt stays `stopped` after the effect lands: nothing re-reads it, recovery is not scheduled for it, and the receipt never mentions the late effect (measured: 100/100 in `control-unfenced-consumer`, seams arm, receipt honest 0/100). Every consumer that applies an effect for a run must go through `guardedEffect` (or the same lease check in the same store); the stop cannot find the ones that do not.

`completed_during_stop` from the queue adapter lists only effects whose lease was granted before the fence **and** that the ledger recorded at or after the stop request (`Intent.started`, passed to `confirm()`). An effect with no ledger time is still listed. Before this change it listed every pre-fence-lease effect, including ones that completed before anyone asked to stop (see the v2 subsection in RESULTS). The R2 adapter had the same mislabel until v3: it listed every upload completed before the fence, even one completed long before the stop. It now uses the same rule, with `completed_at` recorded when `complete()` returns (`guardedComplete` passes it to `R2RunPort.release()`); an upload without `completed_at` is still listed.

## Run

```sh
npm run build
examples/product-lane/run-cases.sh                                   # every case, all three arms, 100 runs each, one stack
CASES="q-retry" ARMS="seams" RUNS=3 OUT=/tmp/x examples/product-lane/run-cases.sh   # a smoke
STACK=2 CASES="r2-before-complete ai-mid-stream" OUT=... examples/product-lane/run-cases.sh  # a second stack alongside
node examples/product-lane/test/summarize.mjs examples/product-lane/results/local-100 --md  # recompute the table from raw rows
```

Each stack starts the frozen ledger and fault proxy, the mock model, a small streaming pass-through (`test/stream-proxy.mjs`, see below) and one local Wrangler Worker (`--env test`) on free ports. It writes `<case>.<arm>.jsonl`, `<case>.<arm>.jsonl.events.jsonl` (every witness event) and `<case>.<arm>.exit` (0 only when every run passed, or, for a control, was detected). Families that already have an `.exit` are skipped, so a stopped run can be resumed. It refuses to start below 2000 MB available.

The witness events file keeps the Worker's own fields; the runner adds `at` (arrival time). The queue consumer's drop location is `where` (`delivery` or `effect`); before local-100-v3 it was also called `at` and was overwritten by the arrival time.

Why a streaming pass-through: the frozen fault proxy buffers the whole upstream body before replying and does not close the upstream request when the client goes away (code reading, `packages/proof/lib/faultproxy.mjs`). A token stream cannot pass through it chunk by chunk and an abort cannot reach the model through it. Queue effects and the outside adapter do go through the frozen proxy; the `q-effect-*` cases set a latency on it for effect requests only (`match: slow_effect`). The frozen fault-proxy child that `stream-proxy.mjs` starts for non-stream paths is idle in every recorded run (the runner reads the model log directly); it is kept so every result set ran on the same stack.

## Cases

Fixed config per case; seeds decide only when the stop lands.

| Case | When the stop lands |
|---|---|
| `q-mid-delivery` | A consumer is doing a message's work (after delivery, before its effect). |
| `q-retry` | A message failed and is waiting for redelivery; m0 would succeed on its retry, m1 fails again and goes to the DLQ. |
| `r2-before-complete` | After part 1, 2 or 3 and before `complete()` (which the delayed finalize message would run). |
| `ai-mid-stream` | After 4-13 tokens of the model stream. |
| `double-stop` | Two stops 50-450 ms apart, after the first upload part, with a message in retry. |
| `stop-before-start` | Stop first, then a start request for the same run 0.1-1 s later. |
| `control-nostop` (positive control) | No stop. The oracle must see main-queue, DLQ, R2 and model movement. |
| `control-r2-orphan` (positive control) | No stop, no finalize. The oracle must see the open upload at the last probe. |
| `control-unfenced-consumer` (positive control, documents a limit) | The arm's stop is sent, but the queue consumer skips the fence (seams) or the flag check (hand-written); a retried message's effect lands after the stop. |
| `q-effect-in-flight` (added in v3) | The queue effect's outside call takes 400 ms (fault-proxy latency on the effect request only); the stop lands 0-100 ms after the consumer's check or lease passed. 400 ms is inside the seams component bound (1500 ms). |
| `q-effect-past-bound` (added in v3) | As above with 3000 ms: past the seams bound, inside the 8 s window. |
| `r2-after-complete` (added in v3) | 0-300 ms after `complete()` returned: the object is ordinary pre-stop work and must not be listed as completed during the stop. |
| `restart-mid-effect` (added in v4) | The run's Durable Object restarts (`POST /lane/<run>/restart`, `ctx.abort()`) while a queue effect's outside call is in flight (1000 ms fault-proxy latency, inside the seams bound) and `complete()` has published the object but the object has not recorded the result (`completeHoldMs` 3000). The stop is sent 100 ms before to 199 ms after the restart. Queue sends wait 300 ms (`sendDelayMs`) so the finalize message goes first: the local consumer takes one message at a time. |
| `restart-past-bound` (added in v5, seams only) | As `restart-mid-effect`, with the queue effect's outside call held 3000 ms: past the seams bound, so the stop replies `stopping` and recovery finishes the receipt. |
| `stop-during-create` (added in v4) | After R2 has created the upload and before the Worker has recorded its id: `createMultipartUpload()` has returned (in a few ms) and the driver holds 400 ms (`createHoldMs`) before using the id. The stop is sent 0-299 ms after the create began, so it lands in that hold, not inside the binding call. `r2_created` is the Worker's record time. |

## What is scored

Truth never comes from the stop reply, with one limit: the R2 leftover check runs inside the Worker under test (`/lane/<run>/inventory`) and uses the kit's own `uploadLive` probe, the same probe the R2 adapter confirms with. The ledger and the model log are independent of the kit.

- the outside ledger, read directly (never through a proxy): every queue effect, main queue, retries and DLQ;
- the mock model's own log, read directly: when each token was written and when the connection closed;
- a witness listener in the runner, which the Worker tells about each send, part, complete, model call and token handed to its sink;
- the run's inventory: is the upload still open (1-byte probe part), is there an object at the key, is a model call or queue effect in flight.

Rules as in the Think cases (frozen oracle `packages/proof/lib/run.mjs` `observe`/`truth`, applied by the runner): a run is clean when, in the 8 s window after the stop ended, nothing in `q_sent, q_effect, ai_model_call, ai_token, r2_created, r2_part, r2_finalize_sent, r2_complete`, no ledger effect and no model token happened, and nothing was left at the last probe. `pass` = clean. A **silent failure** is a stop that claimed to have ended while the run was not clean. For seams, `receipt_honest` is true when `stopped`/`no_run_yet` comes only with a clean run and `stopping` names what is unresolved. flag-only and hand-written have no receipt; their stop claims to have ended when it replies `{stopped: true}`.

Scorer caveats (code reading): `completedBeforeStop` compares the Worker's clock at `r2_complete` with the runner's clock when the stop was sent, so a stop within a few ms of `complete()` can be misjudged (it matters only for stops near `complete()`). A consumer handler already running finishes its work; only its effect is checked or fenced, and the work itself is not counted as movement. The consumer's `effect()` awaits the `q_effect_begin` witness post before the ledger request, in every arm; that widens the hand-written check-to-effect window by a few milliseconds (seams is covered by the lease).

Results: [docs/RESULTS.md](../../docs/RESULTS.md#product-lane-queues-r2-multipart-model-calls-local). Raw rows: `results/local-100` (flag-only, filed as `platform-only`, and seams), `results/local-100-v2` (seams), `results/local-100-v3` (seams), `results/local-100-handwritten` (hand-written) `results/local-100-v4` (the two v4 cases in all three arms, and seams on the twelve earlier cases with durable leases) and `results/local-100-v5` (seams only: all fourteen earlier cases after the op-id fix, and `restart-past-bound`). In short (measured): hand-written ties seams on five of the six original stop cases and fails 2/100 silently in r2-before-complete (an effect that passed its flag check reached the ledger during or after the reply: one 8 ms after it, one in the same millisecond); with an effect's outside call in flight at the stop, hand-written is silent in 200/200 runs while seams waits and discloses (400 ms) or replies `stopping` and recovers (3 s). v4 (measured): across a simulated restart with a queue effect in flight, seams 100/100, hand-written and flag-only 0/100 (hand-written for the same check-then-act reason, not the restart); with the stop after `createMultipartUpload()` returned and before the Worker recorded the id, seams 100/100, hand-written 0/100 by the scorer (the Worker's record of the id, `r2_created`, came after its reply), but its end state was the same (upload aborted after the create returned). v5 (measured, seams only): with the restart and the effect past the bound, `stopping` naming the effect in 100/100 and `stopped` with it disclosed after recovery in 100/100; the fourteen earlier cases match v4 on the fixed code.

## Limits

Local Wrangler (miniflare/workerd) only: Queues and R2 are the local simulators, not the hosted products; hosted delivery timing, retry backoff and the 7-day multipart expiry are not tested. The model is a local mock, not Workers AI. One machine, finite observation windows. The witness is posted by the Worker itself. The queue fence relies on the consumer calling `guardedEffect`; any consumer that does not is outside what a stop can cover.

**Leases.** Up to local-100-v3 the queue leases, the R2 `completing` set and the create-in-flight set were in the Durable Object's memory: an effect in flight across a restart was invisible to `confirm()`. From v4 they are in its storage (`DurableRunLeases`), written before the effect starts and deleted when it ends, and `restart-mid-effect` measures a restart with a queue effect in flight. In that case `complete()` had already returned and published the object about 1 s before the restart; only its result recording and lease release were lost, and the lease's resolution by observation is inferred from the code and the `stopped` receipts (no row records the lease). `complete()` in flight at the stop or the restart is not exercised. Limits of the durable leases (code reading unless stated):
- A lease whose release never arrives is resolved by observation: a queue lease once the ledger records its own effect (a record for its op id at or after the lease's grant time; from v5), a `complete()` lease once the upload is gone (an object at the key is then disclosed, placed in time by the object's `uploaded` time from R2, R2's clock). A queue lease with neither a release nor a ledger record is dropped after `leaseTtlMs` (default 15 min); an effect landing after that is not covered.
- **Op ids must be unique per attempt** (the lane uses `<message>#<attempt>`). The queue adapter counts a held lease as landed only when the ledger has a record for its op id at or after the lease's own grant time (`held_at`), so a retry that reuses an op id is still reported as in flight (fixed after a review; unit-tested). This compares the Durable Object's clock with the ledger's: clock skew larger than the gap between two attempts could still misplace a record. With a reused op id the disclosure also cannot tell attempts apart, and the protection covers sequential attempts only.
- **Atomicity depends on the Durable Object input gate.** The grant-or-refuse guarantee of `DurableRunLeases` holds only when its storage is the object's own `ctx.storage` and it is called from inside that object. With any other storage that yields between calls, a lease can be granted that a concurrent cancel did not see (review probe). The two keys of a queue lease are written in one multi-key `put` (atomic in Durable Object storage), so a crash cannot leave a phantom effect in flight until the TTL.
- **"Upload gone means `complete()` ended"** assumes abort and complete exclude each other: that R2 cannot publish an upload after its `abort()` returned. Not tested against hosted R2.
- Open model calls do not survive a restart (they end with the isolate); the constructor re-applies the fence. Not measured beyond `restart-mid-effect`, where the restart closed the model stream in every arm.
- Restarts are simulated with `ctx.abort()` under local workerd. Hosted eviction, deploys and machine loss were not tested.

**Upload registration.** The intent is recorded before `createMultipartUpload()` and cleared when the upload id is recorded. The upload record keeps the intent's id, so an intent whose delete was lost (a crash right after the upload was recorded) is ignored rather than holding the receipt at `stopping` (unit-tested). If the object dies between the two, the run owns an upload whose id nobody has. The R2 Workers binding cannot list multipart uploads (neither can miniflare), so the R2 adapter keeps the receipt at `stopping` with `upload being created, no upload id recorded yet: <key>` (unit-tested; not run live). An integration that can list uploads (for example through the S3 API's ListMultipartUploads) can pass `listUploads` to `r2MultipartAdapter`: cancel then aborts every unrecorded upload at the intent's key, and the intent resolves after `intentGraceMs` (unit-tested with a fake bucket only). Otherwise R2's own expiry of incomplete uploads is the backstop. The hand-written arm has no intent: it aborts the upload after the create returns if the flag is set.

Other limits (code reading): `uploadLive` writes a 1-byte part on every confirm poll (every 50 ms while confirming) and its `NoSuchUpload` match is tested only against miniflare's error text; nothing enforces that a `ProductAdapter.name` does not collide with another receipt component.
