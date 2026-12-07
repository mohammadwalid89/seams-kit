# seams-kit

A verified stop for Cloudflare Workers, Workflows and Durable Objects. A stop answers "stopped" only when the workflow, the object's timers and sockets, and any outside jobs are confirmed quiet. Otherwise it says "stopping" and finishes later.

## How a stop works

```mermaid
flowchart TD
  A["stop(runId)"] --> B{"Run known?"}
  B -- no --> C["Record the stop; refuse this id for 24h"] --> N(["no_run_yet"])
  B -- yes --> D["Fence the run"] --> E["Schedule recovery"]
  E --> F["Workflow: terminate or already terminal"]
  E --> G["Durable Object: alarms off, sockets closed"]
  E --> H["Outside jobs: fenced, none running"]
  F --> I{"All parts confirmed quiet?"}
  G --> I
  H --> I
  I -- yes --> S(["stopped"])
  I -- no --> T(["stopping: recovery keeps checking"])
```

## What the receipt can say

```mermaid
stateDiagram-v2
  [*] --> no_run_yet: stop before the run exists
  [*] --> already_finished: run had completed
  [*] --> stopping: some part not yet quiet
  [*] --> stopped: every part confirmed
  stopping --> stopped: recovery confirms later
  no_run_yet --> [*]: later creates for that id refused
```

Receipts also list effects that completed during the stop.

## How it is tested

```mermaid
flowchart LR
  R["Proof runner"] -->|fault cases| P["Fault proxy"] --> W["Worker under test"]
  W --> L["Independent outside ledger"]
  R -->|after stop| O["Frozen oracle"]
  L --> O
  W --> O
  O --> V{"Receipt says stopped, but something still moved?"}
  V -- yes --> X["silent failure"]
  V -- no --> OK["pass"]
```

## Results

9,432 test runs over 4 targets. Hosted on the Cloudflare free tier: 36/36 required rows, 0 silent failures, 11/11 security checks. Full table and known limits: [docs/RESULTS.md](docs/RESULTS.md).

## Contents

- [Stop](packages/stop): adapter-based verified cancellation, signed outside protocol and durable reconciliation.
- [Parity](packages/parity): generic claims rendered and published atomically in three views.
- [Telemetry](packages/telemetry): best-effort operation events and an OTel-shaped export.
- [Proof](packages/proof): fault cases, RT1b–RT6, independent outside ledger and strict CLI results.
- [Proof Action](.github/workflows/proof.yml): dispatch a full proof run against a reachable Worker and independent ledger.
- [Readers](packages/readers): local slip model, optional fallback and person hold.
- [Omega Water](templates/omega-water): runnable synthetic water delivery plan, route Workflow and public views.
- [Stop audit skill](skills/stop-audit/SKILL.md): lifecycle mapping, proof run and validated findings.
- [Telemetry explorer](packages/telemetry/explorer.html): open exported JSONL spans in a browser.
- [Example deployments](examples/): local restaurant orders and ticket holds with domain acceptance scripts.
- [Stoppable agent](templates/stoppable-agent): runnable Worker, Workflow and Durable Objects with isolated test hooks.

Run with Node 22.23+ and npm 10+:

```sh
npm install
npm run build
npm test
npm run dev
```

Follow the [template instructions](templates/stoppable-agent/README.md) for the local ledger, fault proxy and proof smoke. [Target hooks](packages/proof/TARGET.md) describe coverage and limits.

## Quick start

Node 22.23+ and npm 10+:

```sh
npm install
npm run build
npm test
```

Then follow the [stoppable-agent template](templates/stoppable-agent/README.md).

[Changelog](CHANGELOG.md) · [Lab notes](https://mohammadwalid.com/#labhome/seams) · [License](LICENSE)
