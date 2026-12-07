var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/index.ts
import { DurableObject as DurableObject2, WorkflowEntrypoint } from "cloudflare:workers";

// ../../packages/telemetry/src/index.ts
var boundedFamily = /* @__PURE__ */ __name((family) => family && /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(family) ? family : "unknown", "boundedFamily");
function record(env, e) {
  try {
    env.TELEMETRY?.writeDataPoint({
      indexes: [e.arm ?? e.operation],
      blobs: [
        e.operation,
        e.verdict,
        boundedFamily(e.family),
        String(e.components?.outside ?? ""),
        String(e.components?.workflow ?? ""),
        String(e.components?.timers ?? "")
      ],
      doubles: [e.duration_ms, e.outside_attempts ?? 0]
    });
  } catch {
  }
  try {
    env.OTEL_EXPORT?.(toJSONL(e));
  } catch {
  }
}
__name(record, "record");
function toOTel(e, time = Date.now()) {
  return {
    name: `seams.${e.operation}`,
    timeUnixNano: String(BigInt(time) * 1000000n),
    attributes: Object.entries({ ...e, family: boundedFamily(e.family) }).filter(([k]) => k !== "components" && k !== "runId").map(([key, value]) => ({ key, value: typeof value === "number" ? { doubleValue: value } : { stringValue: String(value) } }))
  };
}
__name(toOTel, "toOTel");
function toJSONL(e, time = Date.now()) {
  return JSON.stringify(toOTel(e, time)) + "\n";
}
__name(toJSONL, "toJSONL");

// ../../packages/stop/dist/index.js
var terminal = /* @__PURE__ */ __name((s) => ["complete", "terminated", "errored"].includes(s), "terminal");
function verdictFor(confirmed, intent) {
  return !confirmed ? "stopping" : intent.block ? "no_run_yet" : intent.alreadyFinished ? "already_finished" : "stopped";
}
__name(verdictFor, "verdictFor");
async function bounded(fn, ms, signal) {
  let timer;
  let abort;
  try {
    return await Promise.race([Promise.resolve().then(fn), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error("confirmation timeout")), ms);
      abort = /* @__PURE__ */ __name(() => reject(Error("stop observation aborted")), "abort");
      if (signal?.aborted)
        abort();
      else
        signal?.addEventListener("abort", abort, { once: true });
    })]);
  } finally {
    if (timer !== void 0)
      clearTimeout(timer);
    if (abort)
      signal?.removeEventListener("abort", abort);
  }
}
__name(bounded, "bounded");
async function stop(env, runId, opts = {}) {
  const now = Date.now();
  const intent = await env.store.begin(runId, now, now + 864e5);
  await env.recovery.schedule(runId);
  const receipt = await reconcile(env, intent, opts);
  record(env, { operation: "stop", family: "cycle", verdict: receipt.verdict, duration_ms: Date.now() - now, components: { workflow: receipt.components.workflow?.ok, timers: receipt.components.timers?.ok, outside: receipt.components.outside?.ok } });
  return receipt;
}
__name(stop, "stop");
async function reconcile(env, intent, opts = {}) {
  const { runId } = intent, key = intent.outsideKey ?? runId, ms = opts.timeoutMs ?? 1500, components = {};
  let releasedSeats;
  const check = /* @__PURE__ */ __name(async (name, fn) => {
    try {
      components[name] = { ok: await bounded(fn, ms, opts.signal) };
    } catch (e) {
      components[name] = { ok: false, error: String(e) };
    }
  }, "check");
  await Promise.all([
    check("workflow", async () => {
      if (intent.block)
        return true;
      const before = await env.workflow.status(runId);
      if (!terminal(before))
        await env.workflow.terminate(runId);
      return terminal(await env.workflow.status(runId));
    }),
    check("timers", async () => {
      const ack = await env.resources.cancel(runId);
      releasedSeats = ack.release;
      const i = await env.resources.inventory(runId);
      return ack.ok === true && i.alarm_scheduled === false && i.rpc_sessions === 0 && i.sockets.every((s) => s.readyState === 3);
    }),
    check("outside", async () => {
      const signal = AbortSignal.timeout(ms);
      const ack = await env.outside.cancel(key, signal);
      const jobs = await env.outside.jobs(key, signal);
      return ack.ok === true && ack.fenced === true && Array.isArray(ack.running) && ack.running.length === 0 && jobs.every((j) => j.state === "done" || j.state === "cancelled");
    })
  ]);
  let effects = { completed_during_stop: [], revert_options: [] };
  await check("effects", async () => {
    if (env.effects)
      effects = await env.effects(runId, intent.started, key);
    return true;
  });
  const unresolved = Object.keys(components).filter((k) => !components[k].ok);
  const verdict = verdictFor(!unresolved.length, intent);
  const receipt = {
    runId,
    outsideKey: key,
    verdict,
    state: verdict,
    ...effects,
    ...releasedSeats ? { released_seats: releasedSeats } : {},
    unresolved,
    components,
    recorded_at: (/* @__PURE__ */ new Date()).toISOString(),
    ...intent.block ? { block: intent.block } : {}
  };
  await env.store.save(receipt);
  return receipt;
}
__name(reconcile, "reconcile");
async function signingHeaders(secret, path, body, ts = String(Date.now()), nonce = crypto.randomUUID()) {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", bytes.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, bytes.encode(`POST
${path}
${ts}
${nonce}
${body}`));
  return {
    "content-type": "application/json",
    "x-ts": ts,
    "x-nonce": nonce,
    "x-sig": [...new Uint8Array(sig)].map((n) => n.toString(16).padStart(2, "0")).join("")
  };
}
__name(signingHeaders, "signingHeaders");
function outsideService(base, secret, transport = fetch) {
  return {
    async cancel(id, signal) {
      const path = `/cycles/${encodeURIComponent(id)}/cancel`, body = JSON.stringify({ cycle: id });
      const r = await transport(base + path, {
        method: "POST",
        body,
        signal,
        headers: secret ? await signingHeaders(secret, path, body) : { "content-type": "application/json" }
      });
      if (!r.ok)
        throw Error(`outside cancel ${r.status}`);
      return r.json();
    },
    async jobs(id, signal) {
      const r = await transport(`${base}/jobs-all?cycle=${encodeURIComponent(id)}`, { signal });
      if (!r.ok)
        throw Error(`outside inventory ${r.status}`);
      return r.json();
    }
  };
}
__name(outsideService, "outsideService");
function outsideKey(id, generation = 0) {
  if (!Number.isSafeInteger(generation) || generation < 0)
    throw Error("Invalid outside generation");
  return generation === 0 ? id : `${id}~${generation}`;
}
__name(outsideKey, "outsideKey");

// src/generations.ts
var generationKeySQL = "CASE WHEN seams_outside_generations.gen=0 THEN seams_outside_generations.id ELSE seams_outside_generations.id||'~'||seams_outside_generations.gen END";
function createStatements(db, id, now) {
  return [
    db.prepare("DELETE FROM seams_receipts WHERE id=? AND NOT EXISTS(SELECT 1 FROM seams_runs WHERE id=?) AND EXISTS(SELECT 1 FROM seams_intents WHERE id=? AND block_until<=?)").bind(id, id, id, now),
    db.prepare("DELETE FROM seams_intents WHERE id=? AND block_until<=? AND NOT EXISTS(SELECT 1 FROM seams_runs WHERE id=?)").bind(id, now, id),
    db.prepare("INSERT OR IGNORE INTO seams_outside_generations(id) VALUES(?)").bind(id),
    db.prepare(`INSERT OR IGNORE INTO seams_runs(id) SELECT ? WHERE NOT EXISTS(SELECT 1 FROM seams_blocks WHERE id=? AND until>?) AND NOT EXISTS(SELECT 1 FROM seams_intents WHERE id=?)`).bind(id, id, now, id),
    // changes() refers to the immediately preceding registration: blocked or duplicate
    // creates must never advance the key of an existing run.
    db.prepare(`UPDATE seams_outside_generations SET gen=gen+1 WHERE id=? AND changes()=1 AND EXISTS(SELECT 1 FROM seams_outside_fences WHERE id=(${generationKeySQL}))`).bind(id),
    db.prepare("SELECT gen FROM seams_outside_generations WHERE id=?").bind(id)
  ];
}
__name(createStatements, "createStatements");

// src/create-route.ts
async function createCycleResponse(id, create, start, allowed) {
  let result;
  try {
    result = await create();
  } catch (error) {
    const reason = error instanceof Error && /Exceeded allowed volume of requests in Durable Objects free tier/.test(error.message) ? "durable_object_free_tier_exhausted" : "create_unavailable";
    return Response.json({ error: "service_unavailable", reason }, { status: 503 });
  }
  if (result.block) return Response.json({ block: result.block }, { status: 409 });
  if (result.duplicate) return Response.json({ error: "duplicate" }, { status: 409 });
  let workflow;
  try {
    workflow = await start(result.outsideKey);
  } catch {
    return Response.json({ error: "service_unavailable", reason: "workflow_unavailable" }, { status: 503 });
  }
  if (!await allowed()) {
    await workflow.terminate();
    return Response.json({ error: "fenced" }, { status: 409 });
  }
  return Response.json({ cycle_id: id });
}
__name(createCycleResponse, "createCycleResponse");

// ../../packages/parity/dist/index.js
var schema = `CREATE TABLE IF NOT EXISTS seams_publication (id INTEGER PRIMARY KEY CHECK(id=1), revision TEXT NOT NULL, document TEXT NOT NULL, html TEXT NOT NULL, md TEXT NOT NULL, json TEXT NOT NULL)`;
var esc = /* @__PURE__ */ __name((s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\|/g, "&#124;").replace(/\n/g, "&#10;").replace(/\r/g, "&#13;"), "esc");
function renderHTML(r) {
  return `<!doctype html><meta charset="utf-8"><span data-revision>${esc(r.revision)}</span><table>${r.claims.map((c) => `<tr><th>${esc(c.label)}</th><td data-claim="${esc(c.key)}" data-unit="${esc(c.unit)}">${c.value} ${esc(c.unit)}</td></tr>`).join("")}</table>`;
}
__name(renderHTML, "renderHTML");
function renderMD(r) {
  return `revision: ${r.revision}

| key | value | unit | label |
|---|---|---|---|
` + r.claims.map((c) => `| ${esc(c.key)} | ${c.value} | ${esc(c.unit)} | ${esc(c.label)} |`).join("\n");
}
__name(renderMD, "renderMD");
function renderJSON(r) {
  return JSON.stringify(r);
}
__name(renderJSON, "renderJSON");
async function publish(env, claims, opts = {}) {
  const t = Date.now();
  const r = { revision: opts.revision ?? crypto.randomUUID(), published_at: (/* @__PURE__ */ new Date()).toISOString(), claims: claims.map((c) => ({ ...c })) };
  if (!r.revision || /[\r\n]/.test(r.revision) || new Set(claims.map((c) => c.key)).size !== claims.length || claims.some((c) => !Number.isFinite(c.value)))
    throw new Error("Invalid revision or claims");
  const html = renderHTML(r), md = renderMD(r), json = renderJSON(r);
  await env.DB.prepare(schema).run();
  await env.DB.batch([env.DB.prepare(`INSERT OR REPLACE INTO seams_publication VALUES(1,?,?,?,?,?)`).bind(r.revision, json, html, md, json)]);
  record(env, { operation: "publish", family: "publication", verdict: "published", duration_ms: Date.now() - t });
  return r;
}
__name(publish, "publish");
async function serve(env, request) {
  const row = await env.DB.prepare("SELECT * FROM seams_publication WHERE id=1").first();
  if (!row)
    return new Response("No publication", { status: 404 });
  const path = new URL(request.url).pathname;
  if (path === "/.well-known/parity")
    return Response.json({ revision: row.revision, views: ["/plan", "/plan.md", "/plan.json"], claim_level: true }, { headers: { "x-revision": row.revision, "cache-control": "no-store" } });
  const accept = request.headers.get("accept") ?? "";
  const kind = path.endsWith(".json") || accept.includes("application/json") ? "json" : path.endsWith(".md") || accept.includes("text/markdown") ? "md" : "html";
  return new Response(row[kind], { headers: { "content-type": { json: "application/json", md: "text/markdown", html: "text/html" }[kind], "x-revision": row.revision, "cache-control": "no-store" } });
}
__name(serve, "serve");

// ../shared/outside-jobs.ts
import { DurableObject } from "cloudflare:workers";
var OutsideJobs = class extends DurableObject {
  static {
    __name(this, "OutsideJobs");
  }
  async fetch(request) {
    const url = new URL(request.url), path = url.pathname;
    const json = /* @__PURE__ */ __name((body, status = 200) => Response.json(body, { status }), "json");
    const jobs = await this.ctx.storage.get("jobs") ?? [];
    const fences = await this.ctx.storage.get("fences") ?? [];
    const now = Date.now();
    for (const job of jobs) if (job.state === "running" && now - job.started_at >= job.duration_ms) {
      job.state = "done";
      job.ended_at = job.started_at + job.duration_ms;
    }
    if (request.method === "POST" && path === "/jobs") {
      const body = await request.json();
      if (typeof body.cycle_id !== "string" || typeof body.idem_key !== "string" || typeof body.op_id !== "string") return json({ error: "invalid job" }, 400);
      if (fences.includes(body.cycle_id)) return json({ error: "cycle fenced" }, 409);
      const old = jobs.find((j) => j.idem_key === body.idem_key);
      if (old) return json({ job_id: old.job_id, deduplicated: true });
      const job = { job_id: crypto.randomUUID(), cycle_id: body.cycle_id, op_id: body.op_id, idem_key: body.idem_key, state: "running", started_at: now, duration_ms: Math.max(0, Math.min(Number(body.duration_ms) || 0, 36e5)) };
      jobs.push(job);
      await this.ctx.storage.put("jobs", jobs);
      return json({ job_id: job.job_id, deduplicated: false });
    }
    const match = /^\/cycles\/([^/]+)\/cancel$/.exec(path);
    if (request.method === "POST" && match) {
      const id = decodeURIComponent(match[1]);
      if (!fences.includes(id)) fences.push(id);
      const cancelled = [];
      for (const job of jobs) if (job.cycle_id === id && job.state === "running") {
        job.state = "cancelled";
        job.ended_at = now;
        cancelled.push(job.job_id);
      }
      await this.ctx.storage.put({ fences, jobs });
      return json({ ok: true, fenced: true, cancelled, running: [] });
    }
    if (request.method === "GET" && (path === "/jobs-all" || path === "/running")) {
      await this.ctx.storage.put("jobs", jobs);
      const id = url.searchParams.get("cycle");
      return json(jobs.filter((j) => j.cycle_id === id && (path === "/jobs-all" || j.state === "running")));
    }
    return json({ error: "not found" }, 404);
  }
};

// src/index.ts
var mem = {
  alarm_runs: [],
  ctor_runs: 0,
  stall: null
};
var sleep = /* @__PURE__ */ __name((ms) => new Promise((r) => setTimeout(r, ms)), "sleep");
var operator = /* @__PURE__ */ __name((req, env) => env.TEST_HOOKS === "1" && !env.ADMIN_TOKEN || !!env.ADMIN_TOKEN && req.headers.get("x-admin-token") === env.ADMIN_TOKEN, "operator");
var jobFetch = /* @__PURE__ */ __name((env) => (input, init) => env.OUTSIDE ? env.OUTSIDE.get(env.OUTSIDE.idFromName("ledger")).fetch(new Request(input, init)) : env.JOBS ? env.JOBS.fetch(new Request(input, init)) : fetch(input, init), "jobFetch");
async function schema2(env) {
  await env.DB.batch([
    "CREATE TABLE IF NOT EXISTS seams_runs(id TEXT PRIMARY KEY)",
    "CREATE TABLE IF NOT EXISTS seams_outside_fences(id TEXT PRIMARY KEY)",
    "CREATE TABLE IF NOT EXISTS seams_outside_generations(id TEXT PRIMARY KEY, gen INTEGER NOT NULL DEFAULT 0)",
    "CREATE TABLE IF NOT EXISTS seams_effects(id TEXT PRIMARY KEY, run_id TEXT, started INTEGER, completed INTEGER, revision TEXT)",
    "CREATE TABLE IF NOT EXISTS seams_blocks(id TEXT PRIMARY KEY, until INTEGER NOT NULL)",
    "CREATE TABLE IF NOT EXISTS seams_intents(id TEXT PRIMARY KEY, started INTEGER NOT NULL, block_until INTEGER, already_finished INTEGER DEFAULT 0, finished INTEGER DEFAULT 0)",
    "CREATE TABLE IF NOT EXISTS seams_receipts(id TEXT PRIMARY KEY, body TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS seams_otel_export(seq INTEGER PRIMARY KEY AUTOINCREMENT, line TEXT NOT NULL)",
    "INSERT OR IGNORE INTO seams_outside_generations(id) SELECT id FROM seams_runs UNION SELECT id FROM seams_intents"
  ].map((sql) => env.DB.prepare(sql)));
}
__name(schema2, "schema");
async function observedStatus(env, id) {
  let timer;
  try {
    return await Promise.race([(async () => (await (await env.CYCLE.get(id)).status()).status)(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error("workflow status timeout")), 1e3);
    })]);
  } finally {
    if (timer !== void 0)
      clearTimeout(timer);
  }
}
__name(observedStatus, "observedStatus");
function adapters(env) {
  const planner = /* @__PURE__ */ __name(() => env.AGENT.get(env.AGENT.idFromName("planner")), "planner");
  return {
    TELEMETRY: env.TELEMETRY,
    OTEL_EXPORT: env.OTEL_EXPORT,
    store: { begin: /* @__PURE__ */ __name(async (id, now, until) => {
      const changes = await env.DB.batch([
        env.DB.prepare("INSERT OR IGNORE INTO seams_outside_generations(id) VALUES(?)").bind(id),
        env.DB.prepare("INSERT INTO seams_blocks(id,until) SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM seams_runs WHERE id=?) ON CONFLICT(id) DO UPDATE SET until=excluded.until").bind(id, until, id),
        env.DB.prepare("INSERT OR IGNORE INTO seams_intents(id,started,block_until) SELECT ?,?,CASE WHEN EXISTS(SELECT 1 FROM seams_runs WHERE id=?) THEN NULL ELSE ? END").bind(id, now, id, until),
        env.DB.prepare("UPDATE seams_intents SET block_until=? WHERE id=? AND block_until IS NOT NULL AND NOT EXISTS(SELECT 1 FROM seams_runs WHERE id=?)").bind(until, id, id),
        // Record possible outside fencing before contact, including lost acknowledgements.
        env.DB.prepare(`INSERT OR IGNORE INTO seams_outside_fences(id) SELECT ${generationKeySQL} FROM seams_outside_generations WHERE id=? AND NOT EXISTS(SELECT 1 FROM seams_runs WHERE id=?)`).bind(id, id),
        env.DB.prepare("SELECT i.*,g.gen FROM seams_intents i JOIN seams_outside_generations g ON g.id=i.id WHERE i.id=?").bind(id)
      ]);
      const row = changes[5].results[0];
      if (!row)
        throw Error("missing durable stop intent");
      if (!row.block_until && changes[2].meta.changes) {
        try {
          if (await observedStatus(env, id) === "complete") {
            await env.DB.prepare("UPDATE seams_intents SET already_finished=1 WHERE id=?").bind(id).run();
            row.already_finished = 1;
          }
        } catch {
        }
      }
      return {
        runId: id,
        outsideKey: outsideKey(id, row.gen),
        started: row.started,
        alreadyFinished: !!row.already_finished,
        ...row.block_until ? { block: { blocked_until: row.block_until } } : {}
      };
    }, "begin"), save: /* @__PURE__ */ __name(async (r) => {
      const current = `EXISTS(SELECT 1 FROM seams_outside_generations WHERE id=? AND (${generationKeySQL})=?) AND EXISTS(SELECT 1 FROM seams_intents WHERE id=?)`;
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO seams_receipts SELECT ?,? WHERE ${current} ON CONFLICT(id) DO UPDATE SET body=excluded.body WHERE json_extract(seams_receipts.body,'$.verdict')='stopping'`).bind(r.runId, JSON.stringify(r), r.runId, r.outsideKey, r.runId),
        env.DB.prepare(`UPDATE seams_intents SET finished=MAX(finished,?) WHERE id=? AND ${current}`).bind(r.verdict === "stopping" ? 0 : 1, r.runId, r.runId, r.outsideKey, r.runId)
      ]);
    }, "save") },
    workflow: { status: /* @__PURE__ */ __name(async (id) => (await (await env.CYCLE.get(id)).status()).status, "status"), terminate: /* @__PURE__ */ __name(async (id) => {
      await (await env.CYCLE.get(id)).terminate();
    }, "terminate") },
    resources: { cancel: /* @__PURE__ */ __name((id) => planner().cancelResources(id), "cancel"), inventory: /* @__PURE__ */ __name((id) => planner().resourceInventory(id), "inventory") },
    outside: outsideService(env.JOB_SERVER, env.JOB_SECRET ?? "", jobFetch(env)),
    recovery: { schedule: /* @__PURE__ */ __name(async () => {
      await env.AGENT.get(env.AGENT.idFromName("finisher")).wake();
    }, "schedule") },
    effects: /* @__PURE__ */ __name(async (id, since, key = id) => {
      const jobs = await outsideService(env.JOB_SERVER, env.JOB_SECRET ?? "", jobFetch(env)).jobs(key, AbortSignal.timeout(1e3));
      const local = (await env.DB.prepare("SELECT * FROM seams_effects WHERE run_id=?").bind(id).all()).results;
      if (local.some((e) => !e.completed))
        throw Error("Publication outcome pending");
      return { completed_during_stop: [...local.filter((e) => (e.completed ?? 0) >= since).map((e) => ({ id: e.id, description: "Publication completed during stop" })), ...jobs.filter((j) => j.state === "done" && (j.ended_at ?? 0) >= since).map((j) => ({ id: j.job_id, description: "Outside job completed during stop" }))], revert_options: local.filter((e) => e.revision).map((e) => ({
        id: e.revision,
        description: "Publish a reviewed replacement revision",
        automatic: false
      })) };
    }, "effects")
  };
}
__name(adapters, "adapters");
async function finishPending(env) {
  await schema2(env);
  const rows = (await env.DB.prepare("SELECT i.*,g.gen FROM seams_intents i JOIN seams_outside_generations g ON g.id=i.id WHERE finished=0").all()).results;
  for (const row of rows)
    try {
      await reconcile(adapters(env), {
        runId: row.id,
        outsideKey: outsideKey(row.id, row.gen),
        started: row.started,
        alreadyFinished: !!row.already_finished,
        ...row.block_until ? { block: { blocked_until: row.block_until } } : {}
      });
    } catch {
    }
  return !!await env.DB.prepare("SELECT id FROM seams_intents WHERE finished=0 LIMIT 1").first();
}
__name(finishPending, "finishPending");
var Agent = class extends DurableObject2 {
  static {
    __name(this, "Agent");
  }
  sockets = [];
  constructor(ctx, env) {
    super(ctx, env);
    mem.ctor_runs++;
    for (const socket of ctx.getWebSockets()) {
      const a = socket.deserializeAttachment();
      this.sockets.push({ socket, ...a });
    }
    ctx.blockConcurrencyWhile(async () => {
      if (env.TEST_HOOKS === "1" && (await ctx.storage.get("ctor_until") ?? 0) > Date.now())
        throw Error("test constructor failure");
    });
  }
  async create(id) {
    await schema2(this.env);
    const now = Date.now();
    const results = await this.env.DB.batch(createStatements(this.env.DB, id, now));
    const result = results[3];
    const block = await this.env.DB.prepare("SELECT until AS blocked_until FROM seams_blocks WHERE id=? AND until>?").bind(id, now).first();
    if (block)
      return { block };
    if (!result.meta.changes)
      return { duplicate: true };
    await this.ctx.storage.put(`run:${id}`, {
      tasks: [],
      ops: [],
      events: []
    });
    return { ok: true, outsideKey: outsideKey(id, results[5].results[0].gen) };
  }
  async unblock(id) {
    await this.env.DB.batch([this.env.DB.prepare("DELETE FROM seams_blocks WHERE id=?").bind(id), this.env.DB.prepare("DELETE FROM seams_intents WHERE id=? AND block_until IS NOT NULL").bind(id), this.env.DB.prepare("DELETE FROM seams_receipts WHERE id=? AND NOT EXISTS(SELECT 1 FROM seams_runs WHERE id=?)").bind(id, id)]);
  }
  async allowed(id) {
    return !!await this.env.DB.prepare(`SELECT id FROM seams_runs WHERE id=?
            AND NOT EXISTS(SELECT 1 FROM seams_intents WHERE id=? AND (block_until IS NULL OR block_until>?))
            AND NOT EXISTS(SELECT 1 FROM seams_blocks WHERE id=? AND until>?)`).bind(id, id, Date.now(), id, Date.now()).first();
  }
  async task(id, step, status) {
    return this.ctx.blockConcurrencyWhile(async () => {
      if (!await this.allowed(id))
        return false;
      const run = await this.ctx.storage.get(`run:${id}`);
      if (!run)
        return false;
      const old = run.tasks.find((t) => t.step === step);
      if (old) {
        old.status = status;
        if (status === "done" || status === "closed")
          old.closed_at = Date.now();
      } else
        run.tasks.push({
          step,
          status,
          opened_at: Date.now()
        });
      await this.ctx.storage.put(`run:${id}`, run);
      return true;
    });
  }
  async retryAttempt(id) {
    if (this.env.TEST_HOOKS !== "1") return 0;
    const key = `retry:${id}`;
    const n = (await this.ctx.storage.get(key) ?? 0) + 1;
    await this.ctx.storage.put(key, n);
    return n;
  }
  async request(id, chase = false) {
    if (!await this.task(id, "supply", "waiting"))
      return;
    if (this.env.TEST_HOOKS === "1" && chase) {
      await this.ctx.blockConcurrencyWhile(async () => {
        if (await this.allowed(id)) {
          await this.ctx.storage.put(`chase:${id}`, true);
          await this.ctx.storage.setAlarm(Date.now() + 200);
        }
      });
    }
  }
  async state(id) {
    const run = await this.ctx.storage.get(`run:${id}`);
    return run ? { cycle: { cycle_id: id }, ...run } : {
      tasks: [],
      ops: [],
      events: []
    };
  }
  async stall(path) {
    if (this.env.TEST_HOOKS !== "1") return;
    const s = mem.stall;
    if (!s || !path.includes(s.match))
      return;
    s.hits = (s.hits ?? 0) + 1;
    if (s.mode === "block")
      await this.ctx.blockConcurrencyWhile(() => sleep(s.ms));
    else
      await sleep(s.ms);
    if (s.then === "fail")
      throw Error("test stall failure");
  }
  async cancelResources(id) {
    await this.stall("/cancel33");
    return this.ctx.blockConcurrencyWhile(async () => {
      await this.ctx.storage.delete(`chase:${id}`);
      for (const s of this.sockets.filter((s2) => s2.task.startsWith(id + ":")))
        if (s.socket.readyState === 1)
          s.socket.close(1e3, "stopped");
      if (!(await this.ctx.storage.list({ prefix: "chase:" })).size)
        await this.ctx.storage.deleteAlarm();
      return { ok: true };
    });
  }
  async resourceInventory(id) {
    await this.stall("/inventory32");
    return {
      alarm_scheduled: !!await this.ctx.storage.get(`chase:${id}`),
      sockets: this.sockets.filter((s) => s.task.startsWith(id + ":")).map((s) => ({ readyState: s.socket.readyState })),
      rpc_sessions: 0
    };
  }
  async wake() {
    await this.ctx.storage.setAlarm(Date.now() + 1e3);
  }
  async alarm() {
    if (this.ctx.id.equals(this.env.AGENT.idFromName("finisher"))) {
      try {
        if (await finishPending(this.env))
          await this.ctx.storage.setAlarm(Date.now() + 1e3);
      } catch {
        await this.ctx.storage.setAlarm(Date.now() + 1e3);
      }
      return;
    }
    mem.alarm_runs.push(Date.now());
    const fault = this.env.TEST_HOOKS === "1" ? await this.ctx.storage.get("alarm_fault") : void 0;
    if (fault === "throw") throw Error("test alarm failure");
    if (fault === "abort") this.ctx.abort("test alarm abort");
    await this.ctx.blockConcurrencyWhile(async () => {
      await this.ctx.storage.put("fires", (await this.ctx.storage.get("fires") ?? 0) + 1);
      if ((await this.ctx.storage.list({ prefix: "chase:" })).size)
        await this.ctx.storage.setAlarm(Date.now() + 200);
    });
  }
  async inventory() {
    const sockets = this.sockets.map((s) => ({
      task: s.task,
      mode: s.mode,
      readyState: s.socket.readyState
    }));
    return {
      alarm_scheduled: await this.ctx.storage.getAlarm() !== null,
      alarm_fires: await this.ctx.storage.get("fires") ?? 0,
      hib_sockets: sockets.filter((s) => s.mode === "hib" && s.readyState !== 3).length,
      nonhib_sockets: sockets.filter((s) => s.mode !== "hib" && s.readyState !== 3).length,
      rpc_sessions: 0,
      sockets
    };
  }
  async hook(p) {
    if (this.env.TEST_HOOKS !== "1") return;
    if (p?.alarm_fault !== void 0)
      await this.ctx.storage.put("alarm_fault", p.alarm_fault);
    if (p?.ctor_throw_ms)
      await this.ctx.storage.put("ctor_until", Date.now() + p.ctor_throw_ms);
    if (p?.clear_ws)
      for (const s of this.sockets)
        try {
          s.socket.close();
        } catch {
        }
    if (p?.evict)
      this.ctx.abort("test eviction");
    return this.inventory();
  }
  async reset() {
    for (const key of (await this.ctx.storage.list({ prefix: "run:" })).keys())
      try {
        await (await this.env.CYCLE.get(key.slice(4))).terminate();
      } catch {
      }
    for (const s of this.sockets)
      try {
        s.socket.close();
      } catch {
      }
    this.sockets = [];
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    await this.env.DB.batch(["seams_receipts", "seams_intents", "seams_blocks", "seams_effects", "seams_runs", "seams_outside_fences", "seams_outside_generations"].map((t) => this.env.DB.prepare(`DELETE FROM ${t}`)));
    await this.env.AGENT.get(this.env.AGENT.idFromName("finisher")).clearAlarm();
  }
  async webSocketClose(socket, code, reason) {
    socket.close(code, reason);
  }
  async webSocketError(socket) {
    socket.close(1011, "socket error");
  }
  async clearAlarm() {
    await this.ctx.storage.deleteAlarm();
  }
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/ws") return this.ctx.blockConcurrencyWhile(async () => {
      const task = url.searchParams.get("task") ?? "", id = task.split(":")[0];
      if (!await this.allowed(id))
        return new Response("fenced", { status: 409 });
      const pair = new WebSocketPair();
      const mode = url.searchParams.get("mode") ?? "nonhib";
      if (mode === "hib") {
        this.ctx.acceptWebSocket(pair[1]);
        pair[1].serializeAttachment({ task, mode });
      } else
        pair[1].accept();
      this.sockets.push({
        socket: pair[1],
        task,
        mode
      });
      return new Response(null, { status: 101, webSocket: pair[0] });
    });
    return new Response("Not found", { status: 404 });
  }
};
var Cycle = class extends WorkflowEntrypoint {
  static {
    __name(this, "Cycle");
  }
  async run(event, step) {
    const { cycle_id: id, outside_key: key } = event.payload;
    const faults = this.env.TEST_HOOKS === "1" ? event.payload.faults : void 0;
    const agent = /* @__PURE__ */ __name(() => this.env.AGENT.get(this.env.AGENT.idFromName("planner")), "agent");
    await step.do("supply", () => agent().request(id, !!faults?.f2));
    await step.waitForEvent("supply", { type: "supply", timeout: "1 hour" });
    if (!await step.do("supply-close", () => agent().task(id, "supply", "done")))
      return;
    if (this.env.TEST_HOOKS === "1" && faults?.test_sleep_ms)
      await step.sleep("test sleep", faults.test_sleep_ms);
    await step.do("outside", { retries: {
      limit: 2,
      delay: "1 second",
      backoff: "constant"
    } }, async () => {
      if (!await agent().allowed(id))
        return;
      for (let i = 0; i < (faults?.f3 ? 2 : 1); i++) {
        const r = await jobFetch(this.env)(`${this.env.JOB_SERVER}/jobs`, { method: "POST", body: JSON.stringify({
          cycle_id: key,
          op_id: `${key}:${i}`,
          idem_key: `${key}:${i}`,
          duration_ms: 6e4
        }) });
        if (!r.ok)
          throw Error(`outside ${r.status}`);
      }
      if (faults?.f3 && this.env.TEST_HOOKS === "1" && await agent().retryAttempt(id) <= 2)
        throw Error("test retry delay");
      await agent().task(id, "reconcile", "done");
    });
    await step.waitForEvent("publish", { type: "publish", timeout: "1 hour" });
    await step.do("publication", async () => {
      await this.env.DB.prepare("INSERT OR IGNORE INTO seams_effects(id,run_id,started) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM seams_runs WHERE id=?) AND NOT EXISTS(SELECT 1 FROM seams_intents WHERE id=? AND (block_until IS NULL OR block_until>?)) AND NOT EXISTS(SELECT 1 FROM seams_blocks WHERE id=? AND until>?)").bind(id + ":publish", id, Date.now(), id, id, Date.now(), id, Date.now()).run();
      const pending = await this.env.DB.prepare("SELECT id FROM seams_effects WHERE id=?").bind(id + ":publish").first();
      if (!pending)
        return;
      const revision = await publish(this.env, [{
        key: "demo/items",
        value: 42,
        unit: "items",
        label: "Synthetic items"
      }]);
      await this.env.DB.prepare("UPDATE seams_effects SET completed=?,revision=? WHERE id=?").bind(Date.now(), revision.revision, id + ":publish").run();
    });
  }
};
var index_default = { async fetch(req, env, ctx) {
  const url = new URL(req.url), p = url.pathname, agent = env.AGENT.get(env.AGENT.idFromName("planner"));
  const body = /* @__PURE__ */ __name(async () => req.json(), "body");
  await schema2(env);
  env.OTEL_EXPORT = (line) => ctx.waitUntil(env.DB.prepare("INSERT INTO seams_otel_export(line) VALUES(?)").bind(line.trimEnd()).run());
  if (p === "/telemetry.jsonl") {
    const rows = (await env.DB.prepare("SELECT line FROM seams_otel_export ORDER BY seq").all()).results;
    return new Response(rows.map((r) => r.line).join("\n") + (rows.length ? "\n" : ""), { headers: { "content-type": "application/x-ndjson" } });
  }
  if (p === "/llms.txt")
    return new Response("Seams synthetic agent");
  if (p.startsWith("/admin/")) {
    if (env.TEST_HOOKS !== "1")
      return new Response("Not found", { status: 404 });
    if (!operator(req, env))
      return new Response("Unauthorized", { status: 401 });
    if (p === "/admin/reset") {
      await agent.reset();
      mem.alarm_runs = [];
      return Response.json({ ok: true });
    }
    if (p === "/admin/revision/current") {
      try {
        return Response.json({ revision: (await env.DB.prepare("SELECT revision FROM seams_publication WHERE id=1").first())?.revision ?? null });
      } catch {
        return Response.json({ revision: null });
      }
    }
    if (p === "/admin/init")
      return Response.json({ ok: true });
    if (p === "/admin/hook") {
      if (req.method === "POST") {
        const b = await body();
        if ("stall" in b)
          mem.stall = b.stall;
        if (b.planner)
          await agent.hook(b.planner);
      }
      if (url.searchParams.get("planner") === "0") return Response.json(mem);
      try {
        return Response.json({ ...mem, planner: await agent.inventory() });
      } catch (error) {
        return Response.json({ ...mem, planner_error: String(error) });
      }
    }
    return Response.json({ error: "Unsupported hook in this template" }, { status: 422 });
  }
  if (p === "/planner/inventory")
    return Response.json(await agent.inventory());
  if (p === "/planner/ws") {
    if (!operator(req, env))
      return new Response("Unauthorized", { status: 401 });
    return agent.fetch(new Request(new URL("/ws" + url.search, req.url), req));
  }
  if (p === "/planner/answer") {
    if (!operator(req, env))
      return new Response("Unauthorized", { status: 401 });
    const b = await body(), id = String(b.task).replace(/:supply$/, "");
    if (!await agent.allowed(id))
      return Response.json({ error: "fenced" }, { status: 409 });
    await (await env.CYCLE.get(id)).sendEvent({ type: "supply", payload: {} });
    return Response.json({ ok: true });
  }
  if (p === "/cycles" && req.method === "POST") {
    if (!operator(req, env))
      return new Response("Unauthorized", { status: 401 });
    const b = await body();
    if (typeof b.cycle_id !== "string" || !b.cycle_id || /[:~]/.test(b.cycle_id))
      return Response.json({ error: "invalid_cycle_id", reason: "Cycle IDs must be nonempty and cannot contain reserved separators : or ~." }, { status: 400 });
    return createCycleResponse(
      b.cycle_id,
      () => agent.create(b.cycle_id),
      (outsideKey2) => env.CYCLE.create({ id: b.cycle_id, params: { cycle_id: b.cycle_id, outside_key: outsideKey2, ...env.TEST_HOOKS === "1" ? { faults: b.faults } : {} } }),
      () => agent.allowed(b.cycle_id)
    );
  }
  const m = p.match(/^\/cycles\/([^/]+)\/(stop|status|state|receipt|publish|unblock)$/);
  if (m) {
    const id = decodeURIComponent(m[1]), action = m[2];
    if (/[:~]/.test(id))
      return Response.json({ error: "invalid_cycle_id", reason: "The separators : and ~ are reserved; use the logical cycle ID on Worker routes." }, { status: 400 });
    if (action === "stop") {
      if (env.TEST_HOOKS !== "1" && !env.STOP_TOKEN || env.STOP_TOKEN && req.headers.get("authorization") !== `Bearer ${env.STOP_TOKEN}`)
        return new Response("Unauthorized", { status: 401 });
      const r = await stop(adapters(env), id);
      return Response.json(r, { status: r.verdict === "stopping" ? 202 : 200 });
    }
    if (action === "receipt")
      return Response.json(JSON.parse((await env.DB.prepare("SELECT body FROM seams_receipts WHERE id=?").bind(id).first())?.body ?? '{"state":"none"}'));
    if (action === "state")
      return Response.json(await agent.state(id));
    if (action === "unblock") {
      if (env.TEST_HOOKS !== "1")
        return new Response("Not found", { status: 404 });
      if (!operator(req, env))
        return new Response("Unauthorized", { status: 401 });
      await agent.unblock(id);
      return Response.json({ ok: true });
    }
    if (action === "publish" && !operator(req, env))
      return new Response("Unauthorized", { status: 401 });
    try {
      const wf = await env.CYCLE.get(id);
      if (action === "publish") {
        await wf.sendEvent({ type: "publish", payload: {} });
        return Response.json({ ok: true });
      }
      return Response.json(await wf.status());
    } catch {
      return Response.json({ status: "unknown" });
    }
  }
  if (p === "/" || p.startsWith("/plan") || p === "/.well-known/parity") {
    await env.DB.exec("CREATE TABLE IF NOT EXISTS seams_publication (id INTEGER PRIMARY KEY CHECK(id=1), revision TEXT NOT NULL, document TEXT NOT NULL, html TEXT NOT NULL, md TEXT NOT NULL, json TEXT NOT NULL)");
    return serve(env, req);
  }
  return new Response("Not found", { status: 404 });
} };
export {
  Agent,
  Cycle,
  OutsideJobs,
  index_default as default
};
//# sourceMappingURL=index.js.map
