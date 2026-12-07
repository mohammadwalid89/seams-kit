# Reconnaissance

1. Record the commit, Worker entrypoint, route map, bindings, and test mode.
2. Find all Workflow creations and steps, Durable Object alarms and sockets, Agent tasks, queue producers and consumers, scheduled handlers, and outside calls.
3. Give each surface a stable ID in `coverage-ledger.json`. Record its start path, run identifier, stop path, fence, cancellation action, and independent witness.
4. Mark surfaces without a reachable stop path as candidates. Do not infer quietness from an empty Worker response.
