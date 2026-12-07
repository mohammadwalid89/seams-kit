# Local example deployments

[Restaurant order lane](restaurant-order-lane/) and [ticket holds](ticket-holds/) adapt the starter's stop state machine to synthetic domain resources. Omega Water is fictional. Neither example uses real customer data, remote resources or an external payment service.

Use the repository's pinned Node/npm versions. Run `npm install`, `npm run build` and `npm test` from the root. Check `free -m` and `ss -ltn` first; do not start below 3000 MB available memory. Run one Worker at a time and stop only processes you started.

Start the independent in-memory ledger and wrapper proxy in separate terminals:

```sh
mkdir -p runs
JOB_LEDGER=runs/example-ledger.jsonl node packages/proof/lib/job-server.mjs
PROXY_PORT=8791 UPSTREAM=http://127.0.0.1:8790 node examples/tools/forge-proxy.mjs
```

Then choose one example:

```sh
XDG_CONFIG_HOME=/tmp/seams-config WRANGLER_SEND_METRICS=false npx wrangler dev --config examples/restaurant-order-lane/wrangler.jsonc --env test --port 8787 --persist-to /tmp/seams-restaurant-state
LOCAL_STATE=/tmp/seams-restaurant-state node examples/restaurant-order-lane/test/acceptance.mjs
```

For tickets, substitute `ticket-holds` and `/tmp/seams-tickets-state`. Acceptance needs Python 3 with sqlite3 for direct local D1 observations. Its independent witnesses are D1, runtime inventory and the direct ledger; it also checks the response contract. Ticket seat conservation and unique ownership are checked after every case. Do not run acceptance and proof simultaneously: both own the fault controls.

If any default service port is occupied, use Worker 8797, ledger 8800, proxy 8801. Set `JOB_PORT=8800`, `PROXY_PORT=8801`, `UPSTREAM=http://127.0.0.1:8800`, `TARGET_URL=http://127.0.0.1:8797`, `JOB_URL=http://127.0.0.1:8800` and `PROXY_URL=http://127.0.0.1:8801`; pass `--var JOB_SERVER:http://127.0.0.1:8801` to Wrangler. The Worker's JOB_SERVER must point through the proxy; the test's JOB_URL must point directly at the ledger.

Run the frozen CLI with a fresh output path:

```sh
JOB_URL=http://127.0.0.1:8790 PROXY_URL=http://127.0.0.1:8791 node packages/proof/bin/seams-proof.mjs --target http://127.0.0.1:8787 --families double-stop,outside-jobs,outage,rt1b,rt5,rt6 --arms contract33 --limit 2 --repeats 1 --out runs/restaurant-example.jsonl
```

For tickets, the supported proof smoke currently uses `double-stop,outside-jobs,outage,rt1b`. RT6 and RT2 fail the frozen revision oracle on tickets by design: a stop that returns held seats republishes availability and discloses the release (which seats, when) in the receipt and every view, and the runner counts any revision change as movement even when all task, job and event counters are zero. Keep those rows as raw failures; do not change the runner or suppress the real revision. RT6 is gated by the disclosure checker in `examples/ticket-holds/test/rt6-disclosure.mjs`, which matches every release against a pre-stop seat snapshot. RT2 has no automated disclosure check yet (see the Results section of the main README). RT5 is not selected for tickets. The legacy singleton planner inventory is scoped to the last run selected by a state read or stop call; it reads that run’s actual object resources, including its sockets and live expiry. Unrelated runs retain their own timers. This bridges the frozen contract to per-run objects. These aliases are test-only creation adapters: they supply an explicit synthetic critical-step acknowledgement and default domain input. Domain creation always requires the client's acknowledgement. Admin hooks require TEST_HOOKS and honor ADMIN_TOKEN; stops and ticket reverts honor STOP_TOKEN. Keep local secrets in gitignored `.dev.vars.test`. Run default mode without `--env test`, then `node examples/_shared/default-mode.mjs restaurant-order-lane` (or `ticket-holds`) against its running stack.

Receipts include `stop_requested_at`, the first durable intent time; `recorded_at` is the observation time. Concurrent stops keep the former stable.

The wrapper adds `forge_cancel_ack` (200 without forwarding cancellation) and `slow_drip` (one reply byte every 500 ms) to the frozen proxy controls. It does not forward the positive-control header. Truthful inventory must prevent a forged cancellation acknowledgement from becoming a stopped claim. A service that also lies about inventory is outside this trust boundary.

Publication renders all three views and commits them with the D1 pointer in one transaction. For publication associated with a run, use that run ID as the gate's `cycle`. A fence before commit suppresses the revision; a committed revision is disclosed with a reviewed-republication option. Gates and critical-step holds are test-only. Run creation crosses D1, Workflow and object storage; admission checks and compensation cover local races, rather than providing a distributed transaction.

Limits: local Wrangler only, finite observation windows, an in-memory outside ledger, synthetic irreversible effects, no hosted restart or billing evidence, no full release gate. Crash-interrupted irreversible effects may remain unresolved and require manual reconciliation. The examples reserve ':' and '~' rather than supporting delimiter-bearing IDs. The event alarm remains scheduled even with no live holds; per-hold stop inventory reports whether that hold still owns a live expiry. Availability is a revision snapshot, not a live inventory endpoint. Finisher retries have no cutoff and back off to 300 seconds, recording attempts in D1; this is recovery scheduling rather than a guarantee about provider billing. No dedicated pending-I/O instrumentation or hosted runtime retry/eviction certification is included.
