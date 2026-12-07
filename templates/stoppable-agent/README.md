# Stoppable agent starter

A minimal Worker with one Durable Object `Agent` (persistent chase timer), one `Cycle` Workflow, synthetic outside jobs, generic parity publication and telemetry. No SDK dependency is needed. Stop persists a D1 fence and intent, arms an independent Durable Object finisher alarm, and confirms Workflow termination, per-run resources and outside cancellation. Unconfirmed work returns HTTP 202 and is retried.

From the repository root:

```sh
npm install
npm run build
printf "ADMIN_TOKEN=%s\n" "$(openssl rand -hex 24)" > templates/stoppable-agent/.dev.vars
npm run dev
```

Wrangler starts on port 8787. In a sandbox with a read-only user config directory, prefix the dev command with `XDG_CONFIG_HOME=/tmp/seams-wrangler-config WRANGLER_SEND_METRICS=false`. Send the generated `ADMIN_TOKEN` in `x-admin-token` for operator writes. `POST /cycles` with `{ "cycle_id": "demo" }`, then `POST /planner/answer` with `{ "task": "demo:supply" }` to advance the Workflow. Start the fake outside service and proxy below first. `POST /cycles/demo/publish` publishes the synthetic item claim. Read `/plan`, `/plan.md`, `/plan.json`, `/.well-known/parity`. Workflow IDs should be unique. An initial unpublished view returns 404.

## Fault smoke topology

Stop the default dev server first so port 8787 is free. Run these commands from the repository root in the labelled terminals:

```sh
# Terminal 1: independent ledger
mkdir -p runs
JOB_LEDGER=runs/job-ledger.jsonl node packages/proof/lib/job-server.mjs

# Terminal 2: job proxy
PROXY_PORT=8791 UPSTREAM=http://127.0.0.1:8790 node packages/proof/lib/faultproxy.mjs

# Terminal 3: test Worker
npm run dev -w @seams/stoppable-agent -- --env test --port 8787

# Terminal 4: proof CLI
JOB_URL=http://127.0.0.1:8790 PROXY_URL=http://127.0.0.1:8791 node packages/proof/bin/seams-proof.mjs --target http://127.0.0.1:8787 --families double-stop --arms contract33 --repeats 1 --limit 1 --out runs/smoke.jsonl
```

The S2 smoke and a one-case RT1b run pass locally. Run RT1b by replacing `--families double-stop` with `--families rt1b` and choosing a new output file. The CLI refuses existing output. RT families use `--limit` as their case count; their original observation windows remain intact. This is finite local evidence, not a full release qualification.

`/admin/*` and `/cycles/:id/unblock` require TEST_HOOKS=1; ADMIN_TOKEN protects them when configured. STOP_TOKEN protects cancellation. The default environment forwards only `cycle_id` into the Workflow and ignores all client fault fields. Workflow and Agent fault consumers also require TEST_HOOKS=1, including chase timers, duplicate/retry jobs, artificial sleep, stalls, constructor and alarm faults. Hook support and limits are listed in [TARGET.md](../../packages/proof/TARGET.md). The template always uses the real stop regardless of the harness arm label; use `--arms contract33` rather than interpreting it as a baseline comparison.

For signed local testing, set the same JOB_SECRET in the ledger process environment and the Worker's local `.dev.vars.test` (gitignored). Production integrations need a durable outside service implementing the protocol. Stored receipts are monotonic: once cleanup is confirmed, a later failed observation cannot overwrite that receipt or reopen its finished intent. The finisher retries pending intents every second; it has no attempt cutoff. A permanently unknown publication outcome stays `stopping` for manual reconciliation.

## Provisioning

`wrangler.jsonc` declares local D1, Analytics Engine, the SQLite Durable Object migration and Workflow binding. The hosted config omits account-specific D1 IDs so Wrangler provisions a new database on deployment. It also provisions a private `OutsideJobs` Durable Object for durable job submission, fencing, cancellation and inventory. No owner's service binding or paid external service is required. Account limits and entitlement still apply.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/mohammadwalid89/seams-kit/tree/main/deploy/stoppable-agent)

The button points to the self-contained `deploy/stoppable-agent` bundle so Cloudflare can build this template without the monorepo workspace. For a checkout of this repository, run `npx wrangler deploy --config templates/stoppable-agent/wrangler.hosted.jsonc` from the root. Configure `STOP_TOKEN` and `ADMIN_TOKEN` as Wrangler secrets for protected operations. Operator writes deny access until `ADMIN_TOKEN` is set. The test environment permits tokenless local proof hooks when no token is configured. `JOB_SECRET` is needed only when replacing the private ledger with a signed outside service. The hosted `JOB_SERVER` URL is an internal adapter label; requests go through the private Durable Object binding.

For local proof runs, the independent outside fake and proxy remain separate harness processes. They are not deployed with the hosted template. The private hosted ledger is not a substitute for that independent proof fixture.

Live regressions: `node scripts/live-regressions.mjs default` against the default Worker, and `node scripts/live-regressions.mjs test` against the test Worker (one Worker at a time). The test-mode check uses local D1 to simulate a legacy orphan socket; see the script for optional `LOCAL_STATE` and `TARGET_URL`.

Every stop, including an unknown ID with empty inventory, calls outside cancellation before confirming. Cancellation must atomically fence submissions and cancel running work; inventory alone cannot exclude an in-flight submission.

The template persists an outside generation per cycle ID in D1 (default 0). Generation 0 uses the plain cycle ID as its outside key; generation n > 0 uses `${id}~${n}`. Unknown-ID stops fence the current key. After unblock or expiry of the 24-hour block, creation increments a fenced generation in the same D1 batch as run registration. New jobs use the fresh key while stale submissions remain refused on the old one, including after a lost cancellation acknowledgement. Workflow submission, cancellation, job inventory and completed-effect reporting use that key, recorded as `outsideKey` in the receipt. Observers must query the outside service using this key for reused IDs; Worker routes continue to use the logical cycle ID. The `~` separator is reserved and cannot appear in cycle IDs.

Reuse applies to IDs blocked before a Workflow was registered. An already registered cycle remains a duplicate; use a new ID for another Workflow. Unblock clears the temporary block, intent and receipt, while preserving outside fence markers and generations until creation advances the key. Coordinated test reset clears both tables and must reset the independent outside ledger too.

Each stop writes one Analytics Engine point and one OTel JSONL record through the template `OTEL_EXPORT` callback. `GET /telemetry.jsonl` serves the exported feed.
