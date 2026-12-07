---
name: stop-audit
description: Audit a Worker application for untracked work and prove its stop contract against a local preview.
---

# Stop audit

Map every way the application starts or retains work, then trace each one to a durable stop fence, cancellation action, and independent observation. Read [RECONNAISSANCE.md](RECONNAISSANCE.md), [HUNTING.md](HUNTING.md), and [VALIDATION-AND-REPORTING.md](VALIDATION-AND-REPORTING.md) in order.

Use the preview Worker and an independent outside ledger. Run `seams-proof --target <preview> --arms contract33` with the applicable families. Keep unsupported families as inconclusive. A stop response alone is not evidence that work stopped. Save `findings.json` and `coverage-ledger.json`; run both validators before reporting.

`confirmed` requires a reproduced violation with an independent runtime or ledger witness. `needs_validation` identifies a specific missing witness. `rejected` includes the evidence that disproved the candidate. Never turn an unsupported or timed out case into a pass.
