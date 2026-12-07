# Restaurant order lane

Synthetic orders for the fictional Omega Water Café. Prices are integer cents. Creation requires `ack_noncancellable:["notify"]`; notification is an irreversible synthetic D1 row. IDs reserve `:` and `~`.

From the repository root, start the independent ledger and proxy described in the starter README, then run:

```sh
npx wrangler dev --config examples/restaurant-order-lane/wrangler.jsonc --env test --port 8787
node examples/restaurant-order-lane/test/acceptance.mjs
```

Use `/orders`, `/orders/:id/kitchen-confirm`, `/orders/:id/ready`, `/orders/:id/cancel`, `/orders/:id/receipt` and `/orders/:id/ws`. Publish `{items:[{sku,price,available}]}` to `/menu/publish` with `ADMIN_TOKEN` in `x-admin-token`; read `/menu`, `/menu.md`, `/menu.json` and `/.well-known/parity`. Each order stores its priced menu revision. The test environment also exposes the frozen proof contract through `/cycles/*` and `/planner/*`; its create alias supplies the synthetic acknowledgement and menu item. Default mode hides admin hooks and ignores fault fields. Production stop and cancel requests require `STOP_TOKEN` as a bearer token.

Test-only gates use `{cycle,point,state:"hold"|"release"}` at `/admin/gate`; points are `notify`, `before_commit`, `after_commit`. Menu publication uses cycle `menu` unless supplied explicitly. Read the gate until `reached` before racing other operations. An admitted notification completes in the order object independently of Workflow termination; an unknown pending outcome keeps the receipt stopping.

Local development only; finite observations and the in-memory outside ledger are not release-gate evidence. See [example limits](../README.md).
