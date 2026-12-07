# Omega Water operations template

Omega Water is fictional. Route profiles, customers, slips, money and exceptions are synthetic. The template runs a Worker, `Cycle` Workflow, `Agent` Durable Object, D1 and Analytics Engine on free plan bindings. Its S&OP plan comes from `src/sop.ts` and `src/world/plan.ts`. `src/pod/generate.ts` creates full route days, with 25–30 stops each and recorded or contradictory delivery, breakage, transfer, cheque, mixed payment, toll, lunch, and cash short cases. The reconciler checks slips against gate counts, photo references, stock, deposits and driver cash float.

From the repository root:

```sh
npm install
npm run build
npm run dev -w @seams/omega-water
```

The outside service must implement [the signed cancellation protocol](../../packages/stop/docs/outside-protocol.md). For a local test, use the [starter's independent ledger and proxy commands](../stoppable-agent/README.md#fault-smoke-topology), then start this template on port 8787.

Generate a synthetic day with `POST /day/generate` and JSON `{"day":"2026-12-04","seed":5,"routes":3}`. The response gives each route ID and planted truth. `GET /week/plan` computes the weekly plan; `POST /week/publish` publishes one claim set to `/plan`, `/plan.md`, `/plan.json` and `/.well-known/parity`. `/site` links the public views, and `/telemetry` opens the local JSONL explorer.

For each route, upload a grayscale slip to `POST /routes/{id}/slips/{slip_no}` with `width`, `height`, a row-major byte array `gray`, and an optional encoded image for the fallback reader. Then create the run with `POST /cycles` and `{"cycle_id":"<route ID>"}`. Send `POST /planner/answer` with `{"task":"<route ID>:supply"}`. The Workflow reads uploaded slips with `@seams/readers`, reconciles independent records and writes `/routes/{id}/outcome`. Unreadable or contradictory records hold; `POST /routes/{id}/review` records a person's hold acknowledgement and advances the Workflow. `POST /cycles/{id}/publish` publishes the outcome. `POST /cycles/{id}/stop` fences and cancels the Workflow, Durable Object resources, and outside job, returning a receipt; `/cycles/{id}/receipt` reads the stored receipt.

In hosted mode, `ADMIN_TOKEN` is required for day generation, slip upload, review, cycle creation, supply answers, route publication and weekly publication; send it in `x-admin-token`. Cycle creation also requires a generated route ID, and route publication requires a recorded outcome. A generated route day cannot be overwritten, and slips cannot change after its run starts. Hosted stop requests require `STOP_TOKEN` in the bearer authorization header.

The synthetic day generator produces record truth and slip fields, including recorded extra delivery. `test/fixtures/render-slip.py` renders these records into 900×640 grayscale slip images with printed and handwritten-style fields. The acceptance test uploads all 28 images for a generated route and checks a close from the Worker reader and independent D1 outcome; it also checks a missing-image hold. Images are selected from deterministic render variants only when the local reader extracts every field correctly with enough confidence. The five-slip unit sample's exact-field count checks identifier, total, cash, signature, delivered quantities and empty quantities; the full-route acceptance also checks the other fields. The first-render accuracy is reported in the acceptance output. The local model assets are bundled from `packages/readers/assets`. The optional fallback binding uses the free allowance only. No fallback calls are needed to run the generator or reconciliation tests.

For local development, `wrangler.jsonc` provisions D1, the Workflow, Durable Object and static assets. The hosted config omits account-specific D1 IDs so Wrangler provisions a new database. It also provisions a private `OutsideJobs` Durable Object for durable job submission, fencing, cancellation and inventory. It does not bind to the owner's outside service.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/mohammadwalid89/seams-kit/tree/main/deploy/omega-water)

The button points to the self-contained `deploy/omega-water` bundle so Cloudflare can build this template without the monorepo workspace. For a checkout of this repository, run `npx wrangler deploy --config templates/omega-water/wrangler.hosted.jsonc` from the root. Configure `STOP_TOKEN` and `ADMIN_TOKEN` as Wrangler secrets for protected operations. `JOB_SECRET` is needed only when replacing the private ledger with a signed outside service. The hosted `JOB_SERVER` URL is an internal adapter label; requests go through the private Durable Object binding.

Each stop writes one Analytics Engine point and one OTel JSONL record through the template `OTEL_EXPORT` callback. `GET /telemetry.jsonl` serves the exported feed for the explorer.
