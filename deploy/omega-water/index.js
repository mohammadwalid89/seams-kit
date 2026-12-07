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
    "x-sig": [...new Uint8Array(sig)].map((n2) => n2.toString(16).padStart(2, "0")).join("")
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

// src/world/calibration.json
var calibration_default = {
  _about: "Invented route profiles for a synthetic Omega Water scenario. These figures are not measured business data.",
  week: { closed: ["Sun"] },
  stops_per_route_day: { typical: 26, range: [24, 28] },
  routes: {
    R1: { bottles_19l: { mean: 90, sd: 16, min: 55, max: 120 }, weekday_mean: { Mon: 92, Tue: 87, Wed: 82, Thu: 89, Fri: 95, Sat: 105 }, cash_share: 0.55, rate_mix_19l: { "200": 0.5, "220": 0.5 } },
    R2: { bottles_19l: { mean: 72, sd: 12, min: 45, max: 95 }, weekday_mean: { Mon: 74, Tue: 70, Wed: 68, Thu: 72, Fri: 76, Sat: 80 }, cash_share: 0.45, rate_mix_19l: { "200": 0.6, "250": 0.4 } },
    R3: { bottles_19l: { mean: 64, sd: 10, min: 40, max: 85 }, weekday_mean: { Mon: 68, Tue: 65, Wed: 60, Thu: 64, Fri: 67 }, closed_extra: ["Sat"], cash_share: 0.6, rate_mix_19l: { "180": 0.5, "220": 0.5 } }
  },
  avg_rate_19l: 215
};

// src/pod/reconcile.ts
var SKUS = ["refill-19l", "bottle-6l", "case-1_5l", "case-500ml"];
var n = /* @__PURE__ */ __name((c, k) => c[k] ?? 0, "n");
var LUNCH_ALLOWANCE = 500;
function reconcile2(r) {
  const holds = [];
  const h = /* @__PURE__ */ __name((code, detail) => holds.push({ code, detail }), "h");
  if (!r.gate_out_photo || !r.gate_in_photo) h("gate_photo", "Gate count photo reference missing");
  for (const k of SKUS) if (n(r.gate_out, k) !== n(r.sheet_loaded, k)) h("gate_vs_sheet", `${k}: gate ${n(r.gate_out, k)} vs sheet ${n(r.sheet_loaded, k)}`);
  const seen = /* @__PURE__ */ new Map();
  for (const s of r.slips) {
    if (seen.has(s.slip_no)) {
      h("duplicate_slip", s.slip_no);
      continue;
    }
    seen.set(s.slip_no, s);
    const total = s.lines.reduce((a, l) => a + l.delivered * l.rate, 0);
    if (total !== s.total_written) h("slip_total", `${s.slip_no}: lines ${total} vs written ${s.total_written}`);
    const paid = s.cash + s.credit + (s.cheque?.amount ?? 0);
    if (paid !== s.total_written) h("payment_split", `${s.slip_no}: cash+credit+cheque ${paid} vs total ${s.total_written}`);
    if (s.credit > s.total_written) h("credit_over_total", s.slip_no);
    if (!s.signature) h("no_signature", s.slip_no);
  }
  const rows = new Map(r.sheet.map((x) => [x.slip_no, x]));
  for (const [no, s] of seen) {
    const row = rows.get(no);
    if (!row) {
      h("slip_not_on_sheet", no);
      continue;
    }
    for (const k of SKUS) {
      const d = s.lines.filter((l) => l.sku === k).reduce((a, l) => a + l.delivered, 0);
      if (d !== n(row.delivered, k)) h("slip_vs_sheet_qty", `${no} ${k}: slip ${d} vs sheet ${n(row.delivered, k)}`);
    }
    const e = s.lines.reduce((a, l) => a + l.empties, 0);
    if (e !== row.empties) h("slip_vs_sheet_empties", `${no}: slip ${e} vs sheet ${row.empties}`);
    if (s.total_written !== row.amount) h("slip_vs_sheet_amount", `${no}: slip ${s.total_written} vs sheet ${row.amount}`);
  }
  for (const no of rows.keys()) if (!seen.has(no)) h("missing_slip", no);
  for (const k of SKUS) {
    const D = [...seen.values()].reduce((a, s) => a + s.lines.filter((l) => l.sku === k).reduce((b, l) => b + l.delivered, 0), 0);
    const lhs = n(r.gate_out, k) + n(r.transfers_in, k);
    const rhs = D + n(r.gate_in_filled, k) + n(r.breakage, k) + n(r.transfers_out, k);
    if (lhs !== rhs) h("stock_balance", `${k}: out+in ${lhs} vs delivered+back+broken+out ${rhs}`);
  }
  const C = [...seen.values()].reduce((a, s) => a + s.lines.reduce((b, l) => b + l.empties, 0), 0);
  if (C !== r.gate_in_empty) h("empties_balance", `collected ${C} vs gate-in empties ${r.gate_in_empty}`);
  const sl = [...seen.values()];
  const sale = sl.reduce((a, s) => a + s.total_written, 0);
  const cash = sl.reduce((a, s) => a + s.cash, 0), credit = sl.reduce((a, s) => a + s.credit, 0);
  const cheque = sl.reduce((a, s) => a + (s.cheque?.amount ?? 0), 0), recovery = sl.reduce((a, s) => a + s.recovery, 0);
  for (const e of r.expenses) {
    if (e.kind === "lunch" && e.amount > LUNCH_ALLOWANCE) h("lunch_over_allowance", `${e.amount}`);
    if (e.kind !== "lunch" && !e.receipt) h("expense_no_receipt", `${e.kind} ${e.amount}`);
  }
  const exp = r.expenses.reduce((a, e) => a + e.amount, 0);
  const deposit_expected = cash + recovery - exp - r.cash_short;
  if (r.deposit !== deposit_expected) h("deposit", `deposited ${r.deposit} vs expected ${deposit_expected}`);
  if (r.cash_float_end !== r.cash_float_start + cash + recovery - exp - r.cash_short - r.deposit)
    h("cash_float", "Driver float does not balance");
  for (const s of sl) if (s.cheque && !r.cheques_registered.some((c) => c.no === s.cheque.no && c.amount === s.cheque.amount)) h("cheque_not_registered", s.cheque.no);
  return { route: r.route, day: r.day, status: holds.length ? "hold" : "close", holds, totals: { sale, cash, credit, cheque, recovery, deposit_expected } };
}
__name(reconcile2, "reconcile");

// src/pod/generate.ts
var RATES = { "refill-19l": 250, "bottle-6l": 220, "case-1_5l": 720, "case-500ml": 720 };
var OK_KINDS = ["partial_delivery", "extra_delivery", "breakage_recorded", "transfer_recorded", "cheque_registered", "mixed_payment", "toll_with_receipt", "cash_short_recorded", "credit_sale"];
var BAD_KINDS = ["slip_total_wrong", "slip_sheet_qty", "missing_slip", "duplicate_slip", "gate_sheet", "unrecorded_loss", "deposit_short", "cheque_unregistered", "toll_no_receipt", "no_signature"];
var EXPECTED_CODE = {
  slip_total_wrong: "slip_total",
  slip_sheet_qty: "slip_vs_sheet_qty",
  missing_slip: "missing_slip",
  duplicate_slip: "duplicate_slip",
  gate_sheet: "gate_vs_sheet",
  unrecorded_loss: "stock_balance",
  deposit_short: "deposit",
  cheque_unregistered: "cheque_not_registered",
  toll_no_receipt: "expense_no_receipt",
  no_signature: "no_signature"
};
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => (s = Math.imul(s, 1664525) + 1013904223 >>> 0) / 2 ** 32;
}
__name(rng, "rng");
var NAMES = Array.from({ length: 32 }, (_, i) => `Customer ${String(i + 1).padStart(2, "0")}`);
function generateRouteDay(seed, route, day, opts = {}) {
  const r = rng(seed);
  const pick = /* @__PURE__ */ __name((a) => a[Math.floor(r() * a.length)], "pick");
  const P = opts.profile;
  const nStops = P ? P.stops[0] + Math.floor(r() * (P.stops[1] - P.stops[0] + 1)) : 25 + Math.floor(r() * 6);
  let perStop = [];
  if (P) {
    const z = Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
    const total = Math.round(Math.min(P.bottles.max, Math.max(P.bottles.min, P.bottles.mean + 0.6 * P.bottles.sd * z)));
    perStop = Array(nStops).fill(1);
    for (let k = nStops; k < total; k++) perStop[Math.floor(r() * nStops)]++;
  }
  const custRate = /* @__PURE__ */ __name(() => {
    if (!P) return RATES["refill-19l"];
    let u = r();
    for (const [k, v] of Object.entries(P.rateMix)) {
      if ((u -= v) <= 0) return Number(k);
    }
    return Number(Object.keys(P.rateMix).at(-1));
  }, "custRate");
  const slips = [], sheet = [];
  const delivered = {};
  let empties = 0, slipBase = 4e3 + Math.floor(r() * 5e3);
  for (let i = 0; i < nStops; i++) {
    const lines = [];
    const q19 = P ? perStop[i] : 1 + Math.floor(r() * 6);
    lines.push({ sku: "refill-19l", delivered: q19, empties: Math.max(0, q19 - (r() < 0.15 ? 1 : 0)), rate: custRate() });
    if (r() < (P ? 0.08 : 0.25)) {
      const k = pick(["bottle-6l", "case-1_5l", "case-500ml"]);
      lines.push({ sku: k, delivered: 1 + Math.floor(r() * 3), empties: 0, rate: RATES[k] });
    }
    const total = lines.reduce((a, l) => a + l.delivered * l.rate, 0);
    const slip_no = String(slipBase + i);
    const s = {
      slip_no,
      stop: i + 1,
      customer: NAMES[(Math.floor(r() * NAMES.length) + i) % NAMES.length],
      lines,
      total_written: total,
      cash: total,
      credit: P && r() > P.cashShare ? -1 : 0,
      recovery: r() < 0.1 ? 250 * (1 + Math.floor(r() * 4)) : 0,
      signature: true
    };
    slips.push(s);
    for (const l of lines) delivered[l.sku] = (delivered[l.sku] ?? 0) + l.delivered;
    empties += lines.reduce((a, l) => a + l.empties, 0);
  }
  const gate_out = {}, back = {};
  for (const k of SKUS) {
    const d = delivered[k] ?? 0;
    if (k === "refill-19l" || d > 0) {
      const spare = k === "refill-19l" ? 4 + Math.floor(r() * 8) : Math.floor(r() * 3);
      gate_out[k] = d + spare;
      back[k] = spare;
    }
  }
  const rec = {
    route,
    day,
    driver: `driver-${route}`,
    gate_out,
    sheet_loaded: { ...gate_out },
    gate_in_filled: back,
    gate_in_empty: empties,
    gate_out_photo: `synthetic://${day}/${route}/gate-out`,
    gate_in_photo: `synthetic://${day}/${route}/gate-in`,
    cash_float_start: 1e3,
    cash_float_end: 1e3,
    slips,
    sheet: [],
    breakage: {},
    transfers_in: {},
    transfers_out: {},
    expenses: [{ kind: "lunch", amount: 400 }],
    cash_short: 0,
    deposit: 0,
    cheques_registered: []
  };
  const ok = opts.ok ?? [], bad = opts.bad ?? [];
  const slipAt = /* @__PURE__ */ __name((j) => slips[j % slips.length], "slipAt");
  for (const k of ok) {
    const s = slipAt(Math.floor(r() * slips.length));
    if (k === "partial_delivery") {
      const l = s.lines[0];
      if (l.delivered > 1) {
        l.delivered -= 1;
        l.empties = Math.min(l.empties, l.delivered);
        rec.gate_in_filled["refill-19l"] += 1;
      }
    }
    if (k === "extra_delivery") {
      const l = s.lines[0];
      l.delivered += 1;
      l.empties += 1;
      rec.gate_in_filled["refill-19l"] -= 1;
    }
    if (k === "breakage_recorded") {
      rec.gate_in_filled["refill-19l"] -= 1;
      rec.breakage["refill-19l"] = (rec.breakage["refill-19l"] ?? 0) + 1;
    }
    if (k === "transfer_recorded") {
      rec.gate_in_filled["refill-19l"] -= 2;
      rec.transfers_out["refill-19l"] = (rec.transfers_out["refill-19l"] ?? 0) + 2;
    }
    if (k === "cheque_registered") {
      s.cheque = { no: `CHQ${1e5 + Math.floor(r() * 899999)}`, amount: 0 };
    }
    if (k === "mixed_payment") {
      s.credit = 250;
    }
    if (k === "credit_sale") {
      s.credit = -1;
    }
    if (k === "toll_with_receipt") rec.expenses.push({ kind: "toll", amount: 150, receipt: true });
    if (k === "cash_short_recorded") rec.cash_short += 50;
  }
  for (const s of slips) {
    s.total_written = s.lines.reduce((a, l) => a + l.delivered * l.rate, 0);
    if (s.cheque) {
      s.cheque.amount = s.total_written;
      s.cash = 0;
      s.credit = 0;
      rec.cheques_registered.push({ ...s.cheque });
    } else if (s.credit === -1) {
      s.credit = s.total_written;
      s.cash = 0;
    } else {
      s.credit = Math.min(s.credit, s.total_written);
      s.cash = s.total_written - s.credit;
    }
  }
  for (const k of ["refill-19l"]) if ((rec.gate_in_filled[k] ?? 0) < 0) rec.gate_in_filled[k] = 0;
  rec.gate_in_empty = slips.reduce((a, s) => a + s.lines.reduce((b, l) => b + l.empties, 0), 0);
  for (const k of SKUS) {
    const D = slips.reduce((a, s) => a + s.lines.filter((l) => l.sku === k).reduce((b, l) => b + l.delivered, 0), 0);
    const v = D + (rec.gate_in_filled[k] ?? 0) + (rec.breakage[k] ?? 0) + (rec.transfers_out[k] ?? 0) - (rec.transfers_in[k] ?? 0);
    if (v > 0 || rec.gate_out[k] !== void 0) {
      rec.gate_out[k] = v;
      rec.sheet_loaded[k] = v;
    }
  }
  const mkRow = /* @__PURE__ */ __name((s) => {
    const d = {};
    for (const l of s.lines) d[l.sku] = (d[l.sku] ?? 0) + l.delivered;
    const mode = s.cheque ? "cheque" : s.credit === s.total_written && s.total_written > 0 ? "credit" : s.credit > 0 ? "mixed" : "cash";
    return { slip_no: s.slip_no, stop: s.stop, delivered: d, empties: s.lines.reduce((a, l) => a + l.empties, 0), amount: s.total_written, mode };
  }, "mkRow");
  rec.sheet = slips.map(mkRow);
  const cash = slips.reduce((a, s) => a + s.cash, 0), recov = slips.reduce((a, s) => a + s.recovery, 0);
  rec.deposit = cash + recov - rec.expenses.reduce((a, e) => a + e.amount, 0) - rec.cash_short;
  const used = /* @__PURE__ */ new Set();
  const freshSlip = /* @__PURE__ */ __name(() => {
    let j;
    do {
      j = Math.floor(r() * slips.length);
    } while (used.has(j) && used.size < slips.length);
    used.add(j);
    return slips[j];
  }, "freshSlip");
  for (const k of bad) {
    if (k === "slip_total_wrong") {
      const s = freshSlip();
      s.total_written += 100;
      s.cash += 100;
      rec.sheet.find((x) => x.slip_no === s.slip_no).amount += 100;
      rec.deposit += 100;
    }
    if (k === "slip_sheet_qty") {
      const s = freshSlip();
      const row = rec.sheet.find((x) => x.slip_no === s.slip_no);
      row.delivered["refill-19l"] = (row.delivered["refill-19l"] ?? 0) + 1;
    }
    if (k === "missing_slip") {
      const s = freshSlip();
      rec.slips = rec.slips.filter((x) => x !== s);
    }
    if (k === "duplicate_slip") {
      const s = freshSlip();
      rec.slips.push(JSON.parse(JSON.stringify(s)));
    }
    if (k === "gate_sheet") {
      rec.sheet_loaded["refill-19l"] = (rec.sheet_loaded["refill-19l"] ?? 0) + 1;
    }
    if (k === "unrecorded_loss") {
      rec.gate_in_filled["refill-19l"] = (rec.gate_in_filled["refill-19l"] ?? 0) - 1;
    }
    if (k === "deposit_short") {
      rec.deposit -= 200;
    }
    if (k === "cheque_unregistered") {
      const s = freshSlip();
      s.cheque = { no: `CHQ${1e5 + Math.floor(r() * 899999)}`, amount: s.cash };
      rec.deposit -= s.cash;
      s.cash = 0;
      rec.sheet.find((x) => x.slip_no === s.slip_no).mode = "cheque";
    }
    if (k === "toll_no_receipt") {
      rec.expenses.push({ kind: "toll", amount: 150 });
      rec.deposit -= 150;
    }
    if (k === "no_signature") {
      freshSlip().signature = false;
    }
  }
  const expected_codes = [...new Set(bad.map((k) => EXPECTED_CODE[k]))].sort();
  return { record: rec, truth: { route, day, planted_ok: ok, planted_bad: bad, expected_status: bad.length ? "hold" : "close", expected_codes } };
}
__name(generateRouteDay, "generateRouteDay");
function generateDay(seed, day, routes = 6, pBad = 0.5) {
  const r = rng(seed * 7919 + 17);
  const out = [];
  for (let i = 0; i < routes; i++) {
    const ok = OK_KINDS.filter(() => r() < 0.35);
    const bad = r() < pBad ? [BAD_KINDS[Math.floor(r() * BAD_KINDS.length)]] : [];
    out.push(generateRouteDay(seed * 1e3 + i, `R${i + 1}`, day, { ok: [...ok], bad }));
  }
  return out;
}
__name(generateDay, "generateDay");

// ../../packages/readers/dist/reader.js
var Reader = class {
  static {
    __name(this, "Reader");
  }
  f;
  h;
  constructor(h, blob) {
    this.h = h;
    this.f = new Float32Array(blob);
  }
  t(x) {
    const n2 = x.shape.reduce((a, b) => a * b, 1);
    return this.f.subarray(x.offset, x.offset + n2);
  }
  // ---------- preprocessing (matches reader_own.py / train_reader.prep) ----------
  static crop(img, x0, y0, x1, y1) {
    const w = x1 - x0, h = y1 - y0, d = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const sx = x0 + x, sy = y0 + y;
        d[y * w + x] = sx >= 0 && sy >= 0 && sx < img.width && sy < img.height ? img.data[sy * img.width + sx] : 0;
      }
    return { width: w, height: h, data: d };
  }
  prep(c) {
    const d = Uint8Array.from(c.data, (v) => v > 150 ? 255 : v);
    let lo = 255, hi = 0;
    for (const v of d) {
      if (v < lo)
        lo = v;
      if (v > hi)
        hi = v;
    }
    if (hi > lo) {
      const s = 255 / (hi - lo), o = -lo * s;
      for (let i = 0; i < d.length; i++)
        d[i] = Math.max(0, Math.min(255, Math.trunc(d[i] * s + o)));
    }
    const r = resizeBilinear({ width: c.width, height: c.height, data: d }, this.h.W, this.h.H);
    return Float32Array.from(r.data, (v) => 1 - v / 255);
  }
  // ---------- forward ----------
  forward(x) {
    let C = 1, H = this.h.H, W = this.h.W, a = x;
    const pools = [[2, 2], [2, 2], [2, 1], [4, 1]];
    this.h.convs.forEach((cv, i) => {
      const Co = cv.w.shape[0];
      a = conv3x3relu(a, C, H, W, this.t(cv.w), this.t(cv.b), Co);
      C = Co;
      const [ph, pw] = pools[i];
      a = maxpool(a, C, H, W, ph, pw);
      H = Math.floor(H / ph);
      W = Math.floor(W / pw);
    });
    const Tn = W, seq = [];
    for (let t = 0; t < Tn; t++) {
      const v = new Float32Array(C);
      for (let c = 0; c < C; c++)
        v[c] = a[c * W + t];
      seq.push(v);
    }
    const fw = this.gru(seq, "fwd"), bw = this.gru([...seq].reverse(), "bwd").reverse();
    const ow = this.t(this.h.out.w), ob = this.t(this.h.out.b), n2 = ob.length, hid = fw[0].length;
    const out = new Float32Array(Tn * n2);
    for (let t = 0; t < Tn; t++) {
      let mx = -Infinity;
      const z = new Float32Array(n2);
      for (let k = 0; k < n2; k++) {
        let s = ob[k];
        for (let j = 0; j < hid; j++)
          s += ow[k * 2 * hid + j] * fw[t][j] + ow[k * 2 * hid + hid + j] * bw[t][j];
        z[k] = s;
        if (s > mx)
          mx = s;
      }
      let sum = 0;
      for (let k = 0; k < n2; k++) {
        z[k] = Math.exp(z[k] - mx);
        sum += z[k];
      }
      for (let k = 0; k < n2; k++)
        out[t * n2 + k] = z[k] / sum;
    }
    return out;
  }
  gru(seq, dir) {
    const g = this.h.gru[dir], Wih = this.t(g.weight_ih), Whh = this.t(g.weight_hh), bih = this.t(g.bias_ih), bhh = this.t(g.bias_hh);
    const Hd = g.weight_hh.shape[1], In = g.weight_ih.shape[1];
    let h = new Float32Array(Hd);
    const outs = [];
    const sig = /* @__PURE__ */ __name((v) => 1 / (1 + Math.exp(-v)), "sig");
    for (const x of seq) {
      const gi = new Float32Array(3 * Hd), gh = new Float32Array(3 * Hd);
      for (let r = 0; r < 3 * Hd; r++) {
        let s = bih[r];
        for (let j = 0; j < In; j++)
          s += Wih[r * In + j] * x[j];
        gi[r] = s;
        let u = bhh[r];
        for (let j = 0; j < Hd; j++)
          u += Whh[r * Hd + j] * h[j];
        gh[r] = u;
      }
      const nh = new Float32Array(Hd);
      for (let j = 0; j < Hd; j++) {
        const rr = sig(gi[j] + gh[j]), zz = sig(gi[Hd + j] + gh[Hd + j]);
        const nn = Math.tanh(gi[2 * Hd + j] + rr * gh[2 * Hd + j]);
        nh[j] = (1 - zz) * nn + zz * h[j];
      }
      h = nh;
      outs.push(nh);
    }
    return outs;
  }
  // ---------- decode ----------
  read(crop) {
    const p = this.forward(this.prep(crop)), n2 = this.h.chars.length + 1, Tn = p.length / n2;
    let s = "", prev = -1;
    const ps = [];
    for (let t = 0; t < Tn; t++) {
      let best = 0;
      for (let k = 1; k < n2; k++)
        if (p[t * n2 + k] > p[t * n2 + best])
          best = k;
      if (best !== prev && best !== n2 - 1) {
        s += this.h.chars[best];
        ps.push(p[t * n2 + best]);
      }
      prev = best;
    }
    return { text: s, conf: ps.length ? 100 * ps.reduce((a, b) => a + b, 0) / ps.length : -1 };
  }
};
function conv3x3relu(a, C, H, W, w, b, Co) {
  const o = new Float32Array(Co * H * W);
  for (let co = 0; co < Co; co++) {
    const base = co * H * W;
    for (let i = 0; i < H * W; i++)
      o[base + i] = b[co];
    for (let ci = 0; ci < C; ci++) {
      const ab = ci * H * W, wb = (co * C + ci) * 9;
      for (let ky = 0; ky < 3; ky++)
        for (let kx = 0; kx < 3; kx++) {
          const wv = w[wb + ky * 3 + kx];
          if (wv === 0)
            continue;
          for (let y = 0; y < H; y++) {
            const sy = y + ky - 1;
            if (sy < 0 || sy >= H)
              continue;
            const orow = base + y * W, arow = ab + sy * W;
            const xs = Math.max(0, 1 - kx), xe = Math.min(W, W + 1 - kx);
            for (let x = xs; x < xe; x++)
              o[orow + x] += wv * a[arow + x + kx - 1];
          }
        }
    }
    for (let i = 0; i < H * W; i++)
      if (o[base + i] < 0)
        o[base + i] = 0;
  }
  return o;
}
__name(conv3x3relu, "conv3x3relu");
function maxpool(a, C, H, W, ph, pw) {
  const Ho = Math.floor(H / ph), Wo = Math.floor(W / pw), o = new Float32Array(C * Ho * Wo);
  for (let c = 0; c < C; c++)
    for (let y = 0; y < Ho; y++)
      for (let x = 0; x < Wo; x++) {
        let m = -Infinity;
        for (let dy = 0; dy < ph; dy++)
          for (let dx = 0; dx < pw; dx++)
            m = Math.max(m, a[c * H * W + (y * ph + dy) * W + x * pw + dx]);
        o[c * Ho * Wo + y * Wo + x] = m;
      }
  return o;
}
__name(maxpool, "maxpool");
function coeffs(inSize, outSize) {
  const scale = inSize / outSize, fs = Math.max(scale, 1), support = 1 * fs;
  const ks = [];
  for (let xx = 0; xx < outSize; xx++) {
    const center = (xx + 0.5) * scale;
    let xmin = Math.trunc(center - support + 0.5);
    if (xmin < 0)
      xmin = 0;
    let xmax = Math.trunc(center + support + 0.5);
    if (xmax > inSize)
      xmax = inSize;
    const w = [];
    let ww = 0;
    for (let x = xmin; x < xmax; x++) {
      const t = Math.abs((x - center + 0.5) / fs);
      const v = t < 1 ? 1 - t : 0;
      w.push(v);
      ww += v;
    }
    ks.push({ start: xmin, w: w.map((v) => ww ? v / ww : 0) });
  }
  return ks;
}
__name(coeffs, "coeffs");
var PREC = 22;
function resizeBilinear(img, W, H) {
  const kx = coeffs(img.width, W), ky = coeffs(img.height, H);
  const fix = /* @__PURE__ */ __name((k) => k.w.map((v) => Math.round(v * (1 << PREC)) | 0), "fix");
  const mid = new Uint8Array(W * img.height);
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < W; x++) {
      const k = kx[x], wf = fix(k);
      let ss = 1 << PREC - 1;
      for (let i = 0; i < wf.length; i++)
        ss += img.data[y * img.width + k.start + i] * wf[i];
      mid[y * W + x] = Math.max(0, Math.min(255, Math.floor(ss / (1 << PREC))));
    }
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const k = ky[y], wf = fix(k);
    for (let x = 0; x < W; x++) {
      let ss = 1 << PREC - 1;
      for (let i = 0; i < wf.length; i++)
        ss += mid[(k.start + i) * W + x] * wf[i];
      out[y * W + x] = Math.max(0, Math.min(255, Math.floor(ss / (1 << PREC))));
    }
  }
  return { width: W, height: H, data: out };
}
__name(resizeBilinear, "resizeBilinear");

// ../../packages/readers/dist/slip.js
var SKUS2 = ["refill-19l", "bottle-6l", "case-1_5l", "case-500ml"];
var NUM_FIELDS = ["total", "cash", "credit", "recovery", "cheque_amt", ...SKUS2.map((s) => `qty:${s}`), ...SKUS2.map((s) => `empties:${s}`)];
function inkCount(img, b, pad = 6) {
  const c = Reader.crop(img, b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad);
  let n2 = 0;
  for (const v of c.data)
    if (v < 140)
      n2++;
  return n2;
}
__name(inkCount, "inkCount");
function inkRatioInset(img, b) {
  const c = Reader.crop(img, b[0] + 6, b[1] + 6, b[2] - 6, b[3] - 6);
  let n2 = 0;
  for (const v of c.data)
    if (v < 140)
      n2++;
  return n2 / c.data.length;
}
__name(inkRatioInset, "inkRatioInset");
function readSlip(r, img, L, inkMin = 25) {
  const fields = {}, conf = {};
  for (const f of ["slip_no", ...NUM_FIELDS, "cheque_no"]) {
    if (f !== "slip_no" && inkCount(img, L[f]) < inkMin) {
      fields[f] = f === "cheque_no" ? "" : 0;
      conf[f] = 99;
      continue;
    }
    const b = L[f], { text, conf: c } = r.read(Reader.crop(img, b[0] - 6, b[1] - 6, b[2] + 6, b[3] + 6));
    const d = text.replace(/\D/g, "");
    fields[f] = f === "cheque_no" ? d ? `CHQ${d}` : null : f === "slip_no" ? d : d ? Number(d) : null;
    conf[f] = Math.round(c * 10) / 10;
  }
  const s = inkRatioInset(img, L.signature);
  fields.signature = s > 0.01;
  conf.signature = s > 0.03 || s < 3e-3 ? 99 : 50;
  return { fields, conf };
}
__name(readSlip, "readSlip");

// ../../packages/readers/dist/index.js
var confidenceFloor = 85;
var apiName = /* @__PURE__ */ __name((key) => key.replace(/[^A-Za-z0-9_]/g, "_"), "apiName");
var valid = /* @__PURE__ */ __name((key, value) => key === "signature" ? typeof value === "boolean" : key === "cheque_no" ? typeof value === "string" : key === "slip_no" ? typeof value === "string" && /^\d+$/.test(value) : typeof value === "number" && Number.isInteger(value) && value >= 0, "valid");
async function read(env, image, layout) {
  const local = readSlip(new Reader(env.READER_HEADER, env.READER_WEIGHTS), image.gray, layout);
  const fields = { ...local.fields }, conf = { ...local.conf };
  const escalated = Object.keys(fields).filter((key) => !valid(key, fields[key]) || conf[key] < confidenceFloor);
  const holds = [];
  if (escalated.length) {
    if (!env.AI || !image.encoded)
      holds.push(...escalated.map((key) => `person:${key}`));
    else {
      try {
        const requested = Object.fromEntries(escalated.map((key) => [apiName(key), {
          type: key === "signature" ? "boolean" : "number",
          decimals: 0,
          instructions: `Read the ${key} box; an empty box is zero.`
        }]));
        const raw = await env.AI.run("@cf/cloudflare/clairic-flash", {
          model: "clairic-flash",
          state: "Delivery slip: printed form and handwritten numbers. An empty box is zero.",
          images: [image.encoded],
          fields: requested
        });
        if (raw.model !== "clairic-flash")
          throw new Error("model mismatch");
        for (const key of escalated) {
          const answer = raw.answers?.[apiName(key)];
          let value = answer?.value;
          if (value === null)
            value = key === "signature" ? false : 0;
          if (key === "slip_no" && typeof value === "number")
            value = String(value);
          if (key === "cheque_no" && typeof value === "number")
            value = value ? `CHQ${value}` : "";
          const score = Math.round((answer?.confidence ?? 0) * 100);
          if (score >= confidenceFloor && valid(key, value)) {
            fields[key] = value;
            conf[key] = score;
          } else
            holds.push(`person:${key}`);
        }
      } catch {
        holds.push(...escalated.map((key) => `person:${key}`));
      }
    }
  }
  if (fields.signature === false)
    holds.push("no_signature");
  return { outcome: holds.length ? "hold" : "ok", fields, conf, escalated, holds: [...new Set(holds)] };
}
__name(read, "read");

// ../../packages/readers/assets/own-v2.json
var own_v2_default = { chars: "0123456789CHQ", H: 32, W: 160, convs: [{ w: { name: "conv0.w", offset: 0, shape: [32, 1, 3, 3] }, b: { name: "conv0.b", offset: 288, shape: [32] } }, { w: { name: "conv2.w", offset: 320, shape: [64, 32, 3, 3] }, b: { name: "conv2.b", offset: 18752, shape: [64] } }, { w: { name: "conv4.w", offset: 18816, shape: [96, 64, 3, 3] }, b: { name: "conv4.b", offset: 74112, shape: [96] } }, { w: { name: "conv6.w", offset: 74208, shape: [128, 96, 3, 3] }, b: { name: "conv6.b", offset: 184800, shape: [128] } }], gru: { fwd: { weight_ih: { name: "gru.fwd.weight_ih", offset: 184928, shape: [288, 128] }, weight_hh: { name: "gru.fwd.weight_hh", offset: 221792, shape: [288, 96] }, bias_ih: { name: "gru.fwd.bias_ih", offset: 249440, shape: [288] }, bias_hh: { name: "gru.fwd.bias_hh", offset: 249728, shape: [288] } }, bwd: { weight_ih: { name: "gru.bwd.weight_ih", offset: 250016, shape: [288, 128] }, weight_hh: { name: "gru.bwd.weight_hh", offset: 286880, shape: [288, 96] }, bias_ih: { name: "gru.bwd.bias_ih", offset: 314528, shape: [288] }, bias_hh: { name: "gru.bwd.bias_hh", offset: 314816, shape: [288] } } }, out: { w: { name: "out.w", offset: 315104, shape: [14, 192] }, b: { name: "out.b", offset: 317792, shape: [14] } }, floats: 317806, sha256: "2fcee05cddaeb3b011bdfced0523b7579999d69b098a2f60e31efca6571f4915", source_model_sha256: "1f079de5b0c62a3036d4d27f36b7a7d364f97b1a0e8a43d31571642f09d9ed0f" };

// src/pod/workflow.ts
import weights from "./00f9701ef8f0b2c27542ffef89ede3b80f8bcbbf-own-v2.bin";

// ../../packages/readers/assets/layout.json
var layout_default = { slip_no: [690, 28, 880, 72], customer: [170, 92, 860, 132], "qty:refill-19l": [390, 200, 520, 246], "empties:refill-19l": [540, 200, 670, 246], "qty:bottle-6l": [390, 252, 520, 298], "empties:bottle-6l": [540, 252, 670, 298], "qty:case-1_5l": [390, 304, 520, 350], "empties:case-1_5l": [540, 304, 670, 350], "qty:case-500ml": [390, 356, 520, 402], "empties:case-500ml": [540, 356, 670, 402], total: [690, 412, 880, 458], cash: [130, 478, 300, 520], credit: [420, 478, 590, 520], recovery: [720, 478, 880, 520], cheque_no: [170, 532, 420, 574], cheque_amt: [560, 532, 720, 574], signature: [170, 586, 520, 632] };

// src/pod/workflow.ts
async function readAndReconcileRoute(env, id) {
  const row = await env.DB.prepare("SELECT body FROM omega_routes WHERE id=?").bind(id).first();
  if (!row) return "none";
  const route = JSON.parse(row.body);
  const slips = [], unreadable = [];
  for (const base of route.slips) {
    const saved = await env.DB.prepare("SELECT body FROM omega_images WHERE id=? AND slip_no=?").bind(id, base.slip_no).first();
    if (!saved) {
      unreadable.push(base.slip_no);
      continue;
    }
    const img = JSON.parse(saved.body);
    const result = await read(
      { READER_HEADER: own_v2_default, READER_WEIGHTS: weights, AI: env.AI },
      { gray: { width: img.width, height: img.height, data: Uint8Array.from(img.gray) }, encoded: img.encoded },
      layout_default
    );
    if (result.outcome === "hold") {
      unreadable.push(base.slip_no);
      continue;
    }
    const f = result.fields;
    slips.push({
      ...base,
      slip_no: String(f.slip_no),
      total_written: Number(f.total),
      cash: Number(f.cash),
      credit: Number(f.credit),
      recovery: Number(f.recovery),
      signature: !!f.signature,
      cheque: f.cheque_no ? { no: String(f.cheque_no), amount: Number(f.cheque_amt) } : void 0,
      lines: base.lines.map((line) => ({ ...line, delivered: Number(f[`qty:${line.sku}`]), empties: Number(f[`empties:${line.sku}`]) }))
    });
  }
  const outcome = reconcile2({ ...route, slips });
  for (const no of unreadable) outcome.holds.push({ code: "unreadable", detail: `slip ${no}` });
  outcome.status = outcome.holds.length ? "hold" : "close";
  await env.DB.prepare("INSERT OR REPLACE INTO omega_outcomes(id,body) VALUES(?,?)").bind(id, JSON.stringify(outcome)).run();
  return outcome.status;
}
__name(readAndReconcileRoute, "readAndReconcileRoute");

// src/sop.ts
function zOf(p) {
  if (!(p > 0 && p < 1)) throw new Error(`zOf: p must be in (0,1), got ${p}`);
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425, hi = 1 - lo;
  if (p < lo) {
    const q2 = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q2 + c[1]) * q2 + c[2]) * q2 + c[3]) * q2 + c[4]) * q2 + c[5]) / ((((d[0] * q2 + d[1]) * q2 + d[2]) * q2 + d[3]) * q2 + 1);
  }
  if (p > hi) return -zOf(1 - p);
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
__name(zOf, "zOf");

// src/world/plan.ts
var WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
var ASSUMPTIONS = {
  truck_capacity_19l: 120,
  trips_per_route_day: 1,
  filling_rate_per_hour: 60,
  filling_hours_per_day: 8,
  empties_return_days: 7,
  service_level: 0.95
};
var avgRate = /* @__PURE__ */ __name((mix) => {
  let s = 0, w = 0;
  for (const [k, v] of Object.entries(mix)) {
    s += Number(k) * v;
    w += v;
  }
  return s / w;
}, "avgRate");
function weekPlan(week, opts = {}) {
  const A = { ...ASSUMPTIONS, ...opts.assumptions ?? {} }, k = opts.scale ?? 1, z = zOf(A.service_level);
  const routes = [];
  for (const [route, R] of Object.entries(calibration_default.routes)) {
    const rate = avgRate(R.rate_mix_19l);
    const cv = R.bottles_19l.sd / R.bottles_19l.mean;
    for (const day of WEEK) {
      if (calibration_default.week.closed.includes(day) || (R.closed_extra ?? []).includes(day)) continue;
      const p50 = (R.weekday_mean[day] ?? R.bottles_19l.mean) * k, sd = cv * p50;
      const load = Math.ceil(p50 + z * sd);
      routes.push({ route, day, p50: Math.round(p50 * 10) / 10, sd: Math.round(sd * 10) / 10, load, trucks: Math.ceil(load / (A.truck_capacity_19l * A.trips_per_route_day)), revenue_p50_pkr: Math.round(p50 * rate) });
    }
  }
  const cap = A.filling_rate_per_hour * A.filling_hours_per_day;
  const days = WEEK.map((day) => {
    const rs = routes.filter((r) => r.day === day);
    const p50 = rs.reduce((a, r) => a + r.p50, 0), load = rs.reduce((a, r) => a + r.load, 0);
    return { day, p50: Math.round(p50 * 10) / 10, load, filling_hours: Math.round(load / A.filling_rate_per_hour * 10) / 10, over_filling: load > cap };
  });
  const sumP50 = days.reduce((a, d) => a + d.p50, 0);
  const float = Math.ceil(sumP50 / WEEK.length * A.empties_return_days + Math.max(...days.map((d) => d.load)));
  const totals = {
    bottles_p50: Math.round(sumP50),
    load: days.reduce((a, d) => a + d.load, 0),
    revenue_p50_pkr: routes.reduce((a, r) => a + r.revenue_p50_pkr, 0),
    trucks_route_days: routes.reduce((a, r) => a + r.trucks, 0),
    filling_hours: Math.round(days.reduce((a, d) => a + d.filling_hours, 0) * 10) / 10,
    float_bottles: float,
    days_over_filling: days.filter((d) => d.over_filling).length
  };
  const over = days.filter((d) => d.over_filling);
  const extraTruck = routes.filter((r) => r.trucks > 1);
  const decisions = [
    {
      id: `${week}-filling`,
      status: over.length ? "decision needed" : "no action",
      options: over.length ? ["Fill the day before", "Second filling shift", "Cap orders and move to next day"] : [],
      condition: over.length ? `filling over one shift on ${over.map((d) => d.day).join(", ")}` : `filling fits one shift every day (${cap} bottles)`
    },
    {
      id: `${week}-trucks`,
      status: extraTruck.length ? "decision needed" : "no action",
      options: extraTruck.length ? ["Second trip", "Borrow a truck from a lighter route"] : [],
      condition: extraTruck.length ? `${extraTruck.map((r) => `${r.route} ${r.day}`).join(", ")} need more than one truckload` : "one truckload per route-day covers the service level"
    }
  ];
  return { week, assumptions: A, routes, days, totals, decisions };
}
__name(weekPlan, "weekPlan");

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
    "CREATE TABLE IF NOT EXISTS omega_routes(id TEXT PRIMARY KEY, day TEXT NOT NULL, body TEXT NOT NULL, truth TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS omega_images(id TEXT NOT NULL, slip_no TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(id,slip_no))",
    "CREATE TABLE IF NOT EXISTS omega_outcomes(id TEXT PRIMARY KEY, body TEXT NOT NULL)",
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
    const n2 = (await this.ctx.storage.get(key) ?? 0) + 1;
    await this.ctx.storage.put(key, n2);
    return n2;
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
    const routeStatus = await step.do("route-reconcile", () => readAndReconcileRoute(this.env, id));
    if (routeStatus === "hold") await step.waitForEvent("person-review", { type: "review", timeout: "24 hours" });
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
      const outcome = await this.env.DB.prepare("SELECT body FROM omega_outcomes WHERE id=?").bind(id).first();
      const totals = outcome ? JSON.parse(outcome.body).totals : null;
      const revision = await publish(this.env, totals ? Object.entries(totals).map(([key2, value]) => ({
        key: `route/${id}/${key2}`,
        value: Number(value),
        unit: "credits",
        label: `Omega Water ${key2}`
      })) : [{ key: "omega/items", value: 42, unit: "items", label: "Synthetic items" }]);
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
  const operator = /* @__PURE__ */ __name(() => env.TEST_HOOKS === "1" && !env.ADMIN_TOKEN || !!env.ADMIN_TOKEN && req.headers.get("x-admin-token") === env.ADMIN_TOKEN, "operator");
  if (p === "/day/generate" && req.method === "POST") {
    if (!operator()) return new Response("Unauthorized", { status: 401 });
    const b = await body();
    const day = String(b.day ?? "2026-12-04"), seed = Number(b.seed ?? 1);
    const count = Number(b.routes ?? 3), pBad = Number(b.p_bad ?? 0.5);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isSafeInteger(seed) || !Number.isInteger(count) || count < 1 || count > 6 || !Number.isFinite(pBad) || pBad < 0 || pBad > 1)
      return Response.json({ error: "invalid day generation parameters" }, { status: 400 });
    const routes = generateDay(seed, day, count, pBad);
    try {
      await env.DB.batch(routes.map(({ record: record2, truth }) => env.DB.prepare("INSERT INTO omega_routes(id,day,body,truth) VALUES(?,?,?,?)").bind(`${day}-${record2.route}`, day, JSON.stringify(record2), JSON.stringify(truth))));
    } catch {
      return Response.json({ error: "route day already exists" }, { status: 409 });
    }
    return Response.json({ day, routes: routes.map(({ record: record2, truth }) => ({ id: `${day}-${record2.route}`, stops: record2.slips.length, truth })) });
  }
  if (p === "/week/plan") return Response.json(weekPlan(url.searchParams.get("week") ?? "synthetic-week"));
  if (p === "/site") return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>Omega Water</title><h1>Omega Water</h1><p>Synthetic route operations</p><nav><a href="/plan">Plan</a> \xB7 <a href="/plan.md">Markdown</a> \xB7 <a href="/plan.json">JSON</a> \xB7 <a href="/.well-known/parity">Parity</a> \xB7 <a href="/telemetry">Telemetry explorer</a></nav></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
  if (p === "/week/publish" && req.method === "POST") {
    if (!operator()) return new Response("Unauthorized", { status: 401 });
    const plan = weekPlan(url.searchParams.get("week") ?? "synthetic-week");
    const revision = await publish(env, Object.entries(plan.totals).map(([key, value]) => ({ key: `week/${key}`, value: Number(value), unit: key.includes("hours") ? "hours" : "count", label: key.replaceAll("_", " ") })));
    return Response.json(revision);
  }
  const routeImage = p.match(/^\/routes\/([^/]+)\/slips\/([^/]+)$/);
  if (routeImage && req.method === "POST") {
    if (!operator()) return new Response("Unauthorized", { status: 401 });
    const id = decodeURIComponent(routeImage[1]), no = decodeURIComponent(routeImage[2]), b = await body();
    if (!await env.DB.prepare("SELECT id FROM omega_routes WHERE id=?").bind(id).first()) return new Response("Unknown route", { status: 404 });
    if (await env.DB.prepare("SELECT id FROM seams_runs WHERE id=?").bind(id).first()) return Response.json({ error: "route already started" }, { status: 409 });
    if (b.width !== 900 || b.height !== 640 || !Array.isArray(b.gray) || b.gray.length !== b.width * b.height || b.gray.some((v) => !Number.isInteger(v) || Number(v) < 0 || Number(v) > 255) || b.encoded !== void 0 && (typeof b.encoded !== "string" || b.encoded.length > 2e6))
      return Response.json({ error: "invalid grayscale image" }, { status: 400 });
    const saved = await env.DB.prepare("INSERT INTO omega_images(id,slip_no,body) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM seams_runs WHERE id=?) ON CONFLICT(id,slip_no) DO UPDATE SET body=excluded.body WHERE NOT EXISTS(SELECT 1 FROM seams_runs WHERE id=excluded.id)").bind(id, no, JSON.stringify(b), id).run();
    if (!saved.meta.changes) return Response.json({ error: "route already started" }, { status: 409 });
    return Response.json({ ok: true });
  }
  const routeOutcome = p.match(/^\/routes\/([^/]+)\/outcome$/);
  if (routeOutcome) {
    const row = await env.DB.prepare("SELECT body FROM omega_outcomes WHERE id=?").bind(decodeURIComponent(routeOutcome[1])).first();
    return row ? Response.json(JSON.parse(row.body)) : new Response("No outcome", { status: 404 });
  }
  const review = p.match(/^\/routes\/([^/]+)\/review$/);
  if (review && req.method === "POST") {
    if (!operator()) return new Response("Unauthorized", { status: 401 });
    const id = decodeURIComponent(review[1]);
    const outcome = await env.DB.prepare("SELECT body FROM omega_outcomes WHERE id=?").bind(id).first();
    if (!outcome) return new Response("No route outcome", { status: 404 });
    await (await env.CYCLE.get(id)).sendEvent({ type: "review", payload: { decision: "confirm_hold" } });
    return Response.json({ ok: true });
  }
  if (p === "/telemetry") return Response.redirect(new URL("/explorer", req.url).toString(), 302);
  if (p === "/llms.txt")
    return new Response("Seams synthetic agent");
  if (p.startsWith("/admin/")) {
    if (env.TEST_HOOKS !== "1")
      return new Response("Not found", { status: 404 });
    if (env.ADMIN_TOKEN && req.headers.get("x-admin-token") !== env.ADMIN_TOKEN)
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
    if (!operator()) return new Response("Unauthorized", { status: 401 });
    return agent.fetch(new Request(new URL("/ws" + url.search, req.url), req));
  }
  if (p === "/planner/answer") {
    if (!operator()) return new Response("Unauthorized", { status: 401 });
    const b = await body(), id = String(b.task).replace(/:supply$/, "");
    if (!await agent.allowed(id))
      return Response.json({ error: "fenced" }, { status: 409 });
    await (await env.CYCLE.get(id)).sendEvent({ type: "supply", payload: {} });
    return Response.json({ ok: true });
  }
  if (p === "/cycles" && req.method === "POST") {
    if (!operator()) return new Response("Unauthorized", { status: 401 });
    const b = await body();
    if (typeof b.cycle_id !== "string" || !b.cycle_id || /[:~]/.test(b.cycle_id))
      return Response.json({ error: "invalid_cycle_id", reason: "Cycle IDs must be nonempty and cannot contain reserved separators : or ~." }, { status: 400 });
    if (env.TEST_HOOKS !== "1" && !await env.DB.prepare("SELECT id FROM omega_routes WHERE id=?").bind(b.cycle_id).first())
      return Response.json({ error: "unknown route" }, { status: 404 });
    const r = await agent.create(b.cycle_id);
    if ("block" in r)
      return Response.json(r, { status: 409 });
    if ("duplicate" in r)
      return Response.json({ error: "duplicate" }, { status: 409 });
    const workflow = await env.CYCLE.create({ id: b.cycle_id, params: { cycle_id: b.cycle_id, outside_key: r.outsideKey, ...env.TEST_HOOKS === "1" ? { faults: b.faults } : {} } });
    if (!await agent.allowed(b.cycle_id)) {
      await workflow.terminate();
      return Response.json({ error: "fenced" }, { status: 409 });
    }
    return Response.json({ cycle_id: b.cycle_id });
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
      if (env.ADMIN_TOKEN && req.headers.get("x-admin-token") !== env.ADMIN_TOKEN)
        return new Response("Unauthorized", { status: 401 });
      await agent.unblock(id);
      return Response.json({ ok: true });
    }
    if (action === "publish" && !operator()) return new Response("Unauthorized", { status: 401 });
    try {
      const wf = await env.CYCLE.get(id);
      if (action === "publish") {
        if (env.TEST_HOOKS !== "1" && !await env.DB.prepare("SELECT id FROM omega_outcomes WHERE id=?").bind(id).first())
          return Response.json({ error: "route outcome pending" }, { status: 409 });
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
  return env.ASSETS?.fetch(req) ?? new Response("Not found", { status: 404 });
} };
export {
  Agent,
  Cycle,
  OutsideJobs,
  index_default as default
};
//# sourceMappingURL=index.js.map
