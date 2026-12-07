# Outside-job verified stop protocol · v0

Derived from `harness/job-server.mjs` (`verify`, cycle-cancel, running, submit) and `src/index.ts` (`signedPost`, `stopOutside`) in the source snapshot named in `packages/proof/SOURCE_HASHES.json`. This wire protocol is implemented by the stop package outside-service adapter.

## Fence and cancel

`POST /cycles/:id/cancel`, with the cycle ID encoded using `encodeURIComponent`. Content-Type: application/json. The reference caller sends exactly `JSON.stringify({ cycle: id })`. Sign the actual UTF-8 bytes, without reserializing at the receiver.

Required headers:

- `x-ts`: decimal Unix epoch **milliseconds**.
- `x-nonce`: unique per attempt (the reference uses a UUID).
- `x-sig`: lowercase hexadecimal HMAC-SHA256 using a shared secret's UTF-8 bytes.

The signature input is the concatenation below, with literal LF separators and **no final LF**:

```text
POST
<encoded pathname>
<x-ts>
<x-nonce>
<exact request body>
```

The pathname excludes origin and query. Method and pathname must match the request. Require `abs(server_now_ms - ts) <= 30000`. Compare signatures in constant time after checking equal lengths. Reject missing headers, invalid signatures, timestamps outside the window and previously accepted nonces with HTTP 401 and `{ "error": "reason" }`. Retain accepted nonces for 60 seconds and share replay state across instances. Retries use a fresh timestamp, nonce and signature. A replay of identical bytes is rejected even though the cancellation operation is idempotent. The reference permits unsigned calls only when its secret is unset; that is a local harness mode, not authenticated protocol operation.

Atomically fence the cycle **before** cancelling every running job for it. New and in-flight submissions that arrive after the fence must be refused with HTTP 409 `{ "error": "cycle fenced" }`. Include jobs not yet recorded as accepted by the caller. Reference success:

```json
{"ok":true,"fenced":true,"cancelled":["job-1"],"running":[]}
```

`cancelled` is the IDs changed by this attempt; repeat calls may return an empty array. Unknown cycles still acquire a fence and return success. Acknowledgement must mean both fence and cancellation committed; on incomplete work return an error or report running jobs, never manufacture an empty list. The reference keeps fences until explicit test reset (no expiry); Unknown-run 24-hour blocking is maintained by the caller's durable store. Completed effects cannot be undone by cancel.

## Independent read

`GET /running?cycle=<encoded id>` returns HTTP 200 and an array of currently running jobs. Empty array means none observed. Reference fields: `job_id`, `cycle_id`, `op_id`, `idem_key` when supplied, `state: "running"`, `started_at` (epoch ms), and submitted job parameters. No timer handles. Read from authoritative state, not a stale cache. The reference GET is unsigned; production access control is a transport deployment concern and must preserve independent truth access for the harness.

`POST /jobs` uses `idem_key` to deduplicate repeated effects and returns `{ "job_id": "...", "deduplicated": true }` on repeat. The fence takes precedence over deduplication. Job IDs remain stable. Terminal states are `cancelled` or `done`, with `ended_at` in epoch ms. For proof only, `/jobs-all?cycle=` exposes all job records, including terminal ones; `/reset` clears jobs, keys and fences. Never expose reset or the `x-control: plant` positive-control bypass on a production service.

Use TLS outside local development. A lost response is ambiguous: retry with fresh signing headers, then independently query running work. An empty running list alone does not prove future submissions are fenced. The reference in-memory fake is not a durable production server.
