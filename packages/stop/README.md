# @seams/stop

```ts
import { stop, type Receipt, type StopEnvironment } from '@seams/stop';
const receipt: Receipt = await stop(env, runId, { signal });
```

`env` implements `StopEnvironment`: a durable intent/receipt store, Workflow status and termination, per-run Durable Object resource cancellation and inventory, an outside service, and durable recovery scheduling. `stop` records the fence first, arms recovery, then runs bounded cleanup and fresh observations. `reconcile(env, intent)` repeats that work after an alarm or restart. A failed observation remains unresolved; a quiet inventory cannot replace a missing cancellation acknowledgement when cancellation is required.

Verdicts are `stopped`, `stopping`, `no_run_yet`, and `already_finished`. Map `stopping` to HTTP 202; return HTTP 200 only when every applicable component is confirmed. A completed Workflow still needs resource and outside confirmation. Sockets must have runtime `readyState === 3`, including sockets that have received `close()` but remain CLOSING. An aborted observation returns `stopping`; it does not withdraw durable intent. Storage/scheduling failures reject and must never become a success response.

Receipts include `completed_during_stop`, `revert_options`, `unresolved`, component confirmations and `recorded_at`. Completed effects do not change the stop verdict into an undo claim. Supply an authoritative `effects` adapter when operations can complete during cancellation; errors in that adapter prevent confirmation. The adapter must identify pending irreversible work rather than return an empty list for unknown outcomes.

The store must serialize `begin` with run creation: fence existing runs, or persist a 24-hour block for an unknown ID. Repeated calls preserve the first stop time. Creation must refuse active blocks and honor existing fences before starting any effect. Recovery retries unfinished intents without an attempt cutoff, independently of HTTP background lifetime. Inventory covers resources for the requested run; unrelated runs must remain active. The template supplies D1 persistence and an independent finisher Durable Object alarm.

`outsideService(base, secret, transport?)` implements the [signed outside protocol](docs/outside-protocol.md). `signingHeaders` exports exact-byte HMAC-SHA256 signing for integrations. Configure a shared secret outside local development. The outside service must durably fence all submissions, including in-flight and unrecorded jobs, before acknowledging cancellation. An unsigned local fake is only a test fixture.

The default observation timeout is 1500 ms per component; `timeoutMs` can override it. Adapter calls that time out may still settle later, so cancellation and reconciliation must be idempotent. Stop intent and receipt storage must stay independent of a stalled resource adapter.

Every stop, including an unknown ID with empty inventory, calls outside cancellation before confirming. Cancellation must atomically fence submissions and cancel running work; inventory alone cannot exclude an in-flight submission.

The template persists an outside generation per cycle ID in D1 (default 0). Generation 0 uses the plain cycle ID as its outside key; generation n > 0 uses `${id}~${n}`. Unknown-ID stops fence the current key. After unblock or expiry of the 24-hour block, creation increments a fenced generation in the same D1 batch as run registration. New jobs use the fresh key while stale submissions remain refused on the old one, including after a lost cancellation acknowledgement. Workflow submission, cancellation, job inventory and completed-effect reporting use that key, recorded as `outsideKey` in the receipt. Observers must query the outside service using this key for reused IDs; Worker routes continue to use the logical cycle ID. The `~` separator is reserved and cannot appear in cycle IDs.

Reuse applies to IDs blocked before a Workflow was registered. An already registered cycle remains a duplicate; use a new ID for another Workflow. Unblock clears the temporary block, intent and receipt, while preserving outside fence markers and generations until creation advances the key. Coordinated test reset clears both tables and must reset the independent outside ledger too.
