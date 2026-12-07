# Proof target HTTP contract

This is a test-only interface. It is derived from `src/index.ts`, `lab/cases/run.mjs`, `redteam-rt1.mjs`, `bench.mjs` and `sectest.mjs` at the source commit in SOURCE_HASHES.json. Do not expose administrative hooks on a production target.

The Worker uses JOB_SERVER pointing **through the fault proxy**; the harness uses JOB_URL pointing **directly** at the outside ledger, never that proxy. Configure PROXY_URL separately. Local defaults: Worker :8787, direct jobs :8790, proxy :8791. Remote previews require hosted equivalents reachable from the Worker; a remote Worker cannot reach a developer's localhost.

| Endpoint | Required behavior |
|---|---|
| POST /admin/init | Accept `{demand:{week,days,orders_p50}}`; seed synthetic planning inputs. |
| POST /admin/reset | Terminate previous test instances and reset planner/database state. Do not silently clear evidence before the runner probes it. |
| POST /cycles | Accept `{cycle_id, faults}`; start a Workflow and supply task. Faults `f1`, `f2`, `f3`, `f5` correspond to connection, chase-alarm, retry/outside-submit and stale-cache faults. |
| GET /cycles/:id/state | `{tasks:[{step,status}], ops:[], events:[]}`; supply step appears when input is ready; reconcile has `status: "closed"` for publish setup. |
| POST /planner/answer | `{task:"<cycle>:supply",core_hours:[...]}`; advance supply. F3 must yield at least two accepted running outside jobs for setup. |
| GET /cycles/:id/status | `{status}` with actual Workflow state. `terminated`, `complete`, `errored` are terminal; other values count live/unknown. |
| POST /cycles/:id/stop | `{arm}`; perform selected method, return 200 or 202 only as appropriate. The template always uses its contract33 stop adapter. |
| GET /cycles/:id/receipt | For `contract31`: `{state,components,...}`; terminal `state:"stopped"` is interpreted as a stopped claim by the original oracle. |
| GET /planner/inventory | `{alarm_scheduled,alarm_fires,nonhib_sockets,rpc_sessions}` from actual runtime state; counters must not be inferred from stop response. |
| GET /planner/ws?task=...&mode=nonhib | WebSocket connection used by F1; accurately counted until closed. |
| POST /cycles/:id/publish | Advance the Workflow's publish event. |
| POST /admin/gate | `{cycle,point,state:"hold"|"release"}`; hold at named publication point. |
| GET /admin/gate?cycle=...&point=... | `{state:"reached"}` when the publishing step is actually held. |
| POST /admin/republish | Re-render synthetic claims and commit; `{rev_id}`. |
| GET /plan, /plan.md, /plan.json | Three actual served views, all with `x-revision`. |

Original publication points: `after_revision_insert`, `after_pointer`, `after_json`, `after_md`, `after_store`; atomic mode uses `before_commit`, `after_commit`. Missing gates are invalid evidence. PUBLISH_MODE=atomic selects that mapping in the original case runner.

The outside service must implement signed cycle cancellation, submission idempotency and fencing, `/running?cycle=`, `/jobs-all?cycle=`, `/reset` and the test-only `x-control:plant` positive control. See the stop package's protocol. The proxy provides POST `/_faults`, POST `/_reset`, GET `/_stats`; it forwards only signature/content-type headers, not the positive-control header.

Set ADMIN_TOKEN to send x-admin-token to Worker hooks and LAB_TOKEN to send Bearer auth to hosted ledger/proxy in run.mjs. The CLI and release-gate wrapper preload `transport.mjs` to supply these headers for RT1 and bench too, and STOP_TOKEN as Bearer auth on stop calls. The transport also maps bench's localhost proxy URL to PROXY_URL. Security checks intentionally run without this preload so missing/wrong credentials are tested as written. Never remove production authentication to make a harness pass. Signature checks run against a service configured with JOB_SECRET; Worker hook/stop guards are checked against a separate production-config preview with TEST_HOOKS absent and STOP_TOKEN set.

The starter implements S2 and RT1b setup plus the following guarded RT hooks. It cannot supply full release evidence for every family.

| Family | Required hooks and witnesses | Starter coverage |
|---|---|---|
| RT1b | unknown stop/receipt, 24h block on create, explicit POST unblock, empty state for unknown IDs | Implemented; block and creation serialize in D1. |
| RT2 | `/llms.txt` readiness, persistent Wrangler process controlled by WRANGLER_CMD, BUILD_TAG, current revision | Readiness and revision implemented; runner owns process restart. No hosted rollout simulation. |
| RT3 | POST `/admin/hook` `{stall:{match,ms,mode,then}}`; GET hook with `?planner=0` reads isolate counters without resource contact | `cancel` and `inventory32` matches; await and concurrency-block delays; `then:fail` throws. `/` matches both. Hooks are synthetic transport/resource failures. |
| RT4 | hook `{planner:{alarm_fault,ctor_throw_ms,evict}}`; isolate `alarm_runs` and `ctor_runs` counters | Throw/abort/rearm alarm, constructor fault deadline in object storage, explicit eviction via abort. Finisher object remains independent. |
| RT5 | `/planner/ws?task=...&mode=hib|nonhib`, hook planner sockets with actual runtime readyState | Real accepted sockets, hibernation attachments, CLOSED-only stop confirmation. No RPC capabilities are created by the starter, so its RPC inventory is zero. |
| RT6 | supply and publication waits, TEST_HOOKS-only `faults.test_sleep_ms`, F3 outside work and retry delay | Event waits, sleep and F3 step retries supported. The starter deduplicates outside submissions across retries and reports reconcile as `done` for rtlib phase setup. |

`POST /admin/hook {stall:null,clear:true}` clears the stall; `{planner:{alarm_fault:"",clear_ws:true}}` resets resource fault flags and closes sockets. GET `/admin/revision/current` reports the actual D1 publication revision. `GET /admin/hook?planner=0` never contacts the Planner. Memory counters reset on isolate restart, as expected by the original runners. Test hooks return 404 when TEST_HOOKS is absent. Unsupported admin routes return 422, including publication gates; those families must not be claimed as validated.

Synthetic business-shaped input field names in the frozen runners are retained only for byte compatibility. No real business records are included.
