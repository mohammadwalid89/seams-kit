# Ticket holds

Stopping a held ticket run releases its seats and records `released_seats` in the receipt: event and hold IDs, each seat ID, release time, and available counts before and after. The availability claim in HTML, Markdown, and JSON names the released seat IDs and says when they were released back. Repeated stops keep the original disclosure.

RT6's frozen oracle treats every publication revision change as movement. The ticket acceptance layer in `test/rt6-disclosure.mjs` accepts that change only when it exactly matches the stored seat release and receipt, with no new tasks, events, operations, or outside jobs. Run the full family first, then run the disclosure check against its JSONL output; the raw proof exit remains 1 for the disclosed publication change.

RT2's frozen oracle also treats any publication revision change as movement, so ticket-holds fails RT2 8/8 (raw exit 1, `silent_failure=true`) on ffeaaa4. In every row the only change is the stop's own seat release: one availability republish inside the stop request, naming the released seats and time, matching `released_seats` in the receipt. No tasks, events, operations, outside jobs, alarms or publications follow the stop reply, and a restart alone never republishes. Unlike RT6, there is no automated disclosure check for RT2 yet; this rests on a one-off trace analysis of two runs (16 rows) dated 2026-12-07. Known limit: if the worker dies between releasing seats and republishing, availability can stay stale until the next hold change; the receipt still discloses the release.

Synthetic Omega Water event reservations. Initialize `/events/:event/init` with `{capacity}`. Create `/holds` with `{hold_id,event_id,seats,ttl_ms,ack_noncancellable:["issue"]}`; `seats` is a positive seat count. IDs reserve `:` and `~`. Use `/holds/:id/confirm`, `/holds/:id/pay`, `/holds/:id/release`, status and receipt routes. Issued tickets remain sold after release; only explicit `POST /holds/:id/revert {option:"void_tickets"}` returns them.

Production release, stop and ticket revert requests require `STOP_TOKEN` in the bearer authorization header.

```sh
npx wrangler dev --config examples/ticket-holds/wrangler.jsonc --env test --port 8787
node examples/ticket-holds/test/acceptance.mjs
```

Start the independent ledger and proxy first, and run only one Worker stack. The test environment supports the frozen proof contract and automatically creates a synthetic proof event. Default mode hides admin hooks and ignores fault fields. Test-only `/admin/inventory?event=<id>` reports actual SQLite seats, holds, counts and alarm time. `/admin/gate` supports `issue`, `before_commit`, `after_commit`; publication defaults to cycle `availability`.

Every seat belongs to one row with one owner. SQLite transactions reserve, release and sell seats. The shared event expiry alarm is always re-armed, even with no live holds; stopping one hold does not delete another hold's timer. An admitted issue step owns its seats until completion or an explicit revert. Availability views describe one atomic publication revision; they are snapshots rather than live queries.

Local development only. In-memory outside service, finite observation windows, synthetic effects and pending outcomes after a crash do not establish release-gate evidence. See [example limits](../README.md).
