# @seams/telemetry

`record(env, event)` makes one best-effort Analytics Engine `writeDataPoint` call. It never throws into the operation. `publish` calls it once after a successful commit; the starter records each verified stop attempt once. A failed publish does not claim a successful publication event.

The starter stop route supplies the arm index, verdict/component blobs and duration/attempt doubles. This package adds an operation blob so stop and publish share a dataset. No run ID is derived or recorded. Callers supply an optional low-cardinality `family` label (1–32 ASCII letters, digits or underscores, starting with a letter); invalid or absent labels become `unknown`. Keep labels generic: never supply identifiers, secrets, request bodies or claims. Numeric slots: duration_ms, outside_attempts. Blob slots: operation, verdict, caller family, outside, workflow, timers. Index: arm or operation.

`toOTel(event, timeMs?)` returns an OTel-shaped span with a nanosecond timestamp and typed attributes. `toJSONL` serializes one span per line. Set `OTEL_EXPORT` to receive each line after `record`; exporter failures cannot change operation outcomes. Open [the explorer](explorer.html) in a browser to inspect a JSONL export locally.
