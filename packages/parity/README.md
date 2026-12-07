# @seams/parity

```ts
import { publish, serve } from '@seams/parity';
await publish(env, [{key:'demo/items',value:42,unit:'items',label:'Synthetic items'}]);
return serve(env, request);
```

`env.DB` is D1; `env.TELEMETRY` is optional. Render first, then atomically replace the revision and all three views in one D1 batch. This generalizes `publishAtomic` from `src/index.ts`; it does not port business planning, storefront data or decision records. UUID revisions avoid the source's concurrent MAX(seq) allocation race. Concurrent publications are last-commit-wins, with each stored revision whole.

`serve` handles `/plan`, `/plan.md`, `/plan.json` and `/.well-known/parity`; Accept negotiation works on `/plan`. Responses include `x-revision` and `no-store`. The well-known record identifies the committed revision and view paths. `renderHTML`, `renderMD`, `renderJSON` and corresponding `from*` extractors are public. `check(authoritative, extracted)` checks keys, coverage, duplicates, units, numeric values (source tolerance 0.05), labels and revision. Labels and robust markup escaping are generic additions. This is claim-level parity, never a text diff.

`freshness(newRevision, extractedViews)` checks every read after a republish against that expected revision; a stale old revision fails even when its facts happen to match. Sequential network reads can straddle commits: retry against the newest authoritative revision. No global snapshot is promised across separate HTTP requests. Initialize by publishing before serving; the starter creates the table for its initial empty state. The D1 table name is reserved for this package. Options allow an explicit nonempty, single-line revision ID; caller-supplied IDs must be unique across publishes.
