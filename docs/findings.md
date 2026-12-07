# Findings carried forward

Summarized from `reports/cases/FINDINGS.md` in the source snapshot. These findings explain design decisions; they are not pass-rate claims for this toolkit.

- **F-001:** Stop missed a job whose submission was in flight because reconciliation scanned only accepted operations. Reconcile intents from the independent ledger, run another pass, and fence submissions at the outside service.
- **F-002:** One lost cancellation request threw out of the stop loop, leaving later jobs untouched. Use bounded retries per operation, continue after errors, and report unresolved jobs honestly.
- **F-003:** Moving the revision pointer before cached views were ready stranded mixed human and agent revisions after a stop. Render first and commit every view with the pointer atomically. Separate HTTP reads can still straddle a commit.
- **F-004:** A stop before create left no cancellation tombstone; later create started the run. Shared timer state also allowed rearming. The toolkit implements unknown-run blocking, per-run fences and timer rechecks.

The existing oracles observe specific components and windows. They are not a proof that every unmonitored side effect ceased. RT1 covers stop overtaking create; continuing outage must never be silently called stopped. Full release evidence requires a separately provisioned target.
