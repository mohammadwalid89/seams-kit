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

[Lab notes](https://mohammadwalid.com/#labhome/seams)

[Changelog](../CHANGELOG.md) · [Boundary findings](../docs/findings.md) · [License](../LICENSE)
