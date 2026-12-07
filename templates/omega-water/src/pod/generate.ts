// Synthetic Omega Water route-days with planted exceptions and exact ground truth.
// Fictional customers and amounts; sizes follow the synthetic driver sheets (25–30 stops per route).
import CAL from "../world/calibration.json" with { type: "json" };
import { SKUS, type SkuId, type Counts, type RouteDay, type Slip, type SheetRow } from "./reconcile.js";

export const RATES: Record<SkuId, number> = { "refill-19l": 250, "bottle-6l": 220, "case-1_5l": 720, "case-500ml": 720 };

// Exceptions a real day contains. "ok" kinds are recorded consistently and must close; "bad" kinds must hold.
export const OK_KINDS = ["partial_delivery", "extra_delivery", "breakage_recorded", "transfer_recorded", "cheque_registered", "mixed_payment", "toll_with_receipt", "cash_short_recorded", "credit_sale"] as const;
export const BAD_KINDS = ["slip_total_wrong", "slip_sheet_qty", "missing_slip", "duplicate_slip", "gate_sheet", "unrecorded_loss", "deposit_short", "cheque_unregistered", "toll_no_receipt", "no_signature"] as const;
export const EXPECTED_CODE: Record<(typeof BAD_KINDS)[number], string> = {
  slip_total_wrong: "slip_total", slip_sheet_qty: "slip_vs_sheet_qty", missing_slip: "missing_slip", duplicate_slip: "duplicate_slip",
  gate_sheet: "gate_vs_sheet", unrecorded_loss: "stock_balance", deposit_short: "deposit", cheque_unregistered: "cheque_not_registered",
  toll_no_receipt: "expense_no_receipt", no_signature: "no_signature",
};

export interface Truth { route: string; day: string; planted_ok: string[]; planted_bad: string[]; expected_status: "close" | "hold"; expected_codes: string[] }

export function rng(seed: number) { let s = seed >>> 0 || 1; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); }

const NAMES = Array.from({length: 32}, (_, i) => `Customer ${String(i + 1).padStart(2, "0")}`);

export interface Profile { bottles: { mean: number; sd: number; min: number; max: number }; cashShare: number; rateMix: Record<string, number>; stops: [number, number] }

export function profileFor(route: string, weekday: string): Profile | null {
  const R = (CAL as any).routes[route]; if (!R) throw new Error(`no calibration for ${route}`);
  if ((CAL as any).week.closed.includes(weekday) || (R.closed_extra ?? []).includes(weekday)) return null;
  const m = R.weekday_mean[weekday] ?? R.bottles_19l.mean;
  return { bottles: { ...R.bottles_19l, mean: m }, cashShare: R.cash_share, rateMix: R.rate_mix_19l, stops: (CAL as any).stops_per_route_day.range };
}

export function generateRouteDay(seed: number, route: string, day: string, opts: { ok?: string[]; bad?: string[]; profile?: Profile } = {}): { record: RouteDay; truth: Truth } {
  const r = rng(seed);
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)];
  const P = opts.profile;
  const nStops = P ? P.stops[0] + Math.floor(r() * (P.stops[1] - P.stops[0] + 1)) : 25 + Math.floor(r() * 6);
  // realistic profile: route total from a normal around the weekday mean, spread over stops; per-customer 19 L rate from the synthetic mix
  let perStop: number[] = [];
  if (P) {
    const z = Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
    const total = Math.round(Math.min(P.bottles.max, Math.max(P.bottles.min, P.bottles.mean + 0.6 * P.bottles.sd * z)));
    perStop = Array(nStops).fill(1); for (let k = nStops; k < total; k++) perStop[Math.floor(r() * nStops)]++;
  }
  const custRate = () => { if (!P) return RATES["refill-19l"]; let u = r(); for (const [k, v] of Object.entries(P.rateMix)) { if ((u -= v) <= 0) return Number(k); } return Number(Object.keys(P.rateMix).at(-1)); };
  const slips: Slip[] = [], sheet: SheetRow[] = [];
  const delivered: Counts = {};
  let empties = 0, slipBase = 4000 + Math.floor(r() * 5000);
  for (let i = 0; i < nStops; i++) {
    const lines = [];
    const q19 = P ? perStop[i] : 1 + Math.floor(r() * 6);
    lines.push({ sku: "refill-19l" as SkuId, delivered: q19, empties: Math.max(0, q19 - (r() < 0.15 ? 1 : 0)), rate: custRate() });
    if (r() < (P ? 0.08 : 0.25)) { const k = pick(["bottle-6l", "case-1_5l", "case-500ml"] as const); lines.push({ sku: k, delivered: 1 + Math.floor(r() * 3), empties: 0, rate: RATES[k] }); }
    const total = lines.reduce((a, l) => a + l.delivered * l.rate, 0);
    const slip_no = String(slipBase + i);
    const s: Slip = { slip_no, stop: i + 1, customer: NAMES[(Math.floor(r() * NAMES.length) + i) % NAMES.length], lines, total_written: total,
      cash: total, credit: P && r() > P.cashShare ? -1 : 0, recovery: r() < 0.1 ? 250 * (1 + Math.floor(r() * 4)) : 0, signature: true };
    slips.push(s);
    for (const l of lines) delivered[l.sku] = (delivered[l.sku] ?? 0) + l.delivered;
    empties += lines.reduce((a, l) => a + l.empties, 0);
  }
  const gate_out: Counts = {}, back: Counts = {};
  for (const k of SKUS) { const d = delivered[k] ?? 0; if (k === "refill-19l" || d > 0) { const spare = k === "refill-19l" ? 4 + Math.floor(r() * 8) : Math.floor(r() * 3); gate_out[k] = d + spare; back[k] = spare; } }
  const rec: RouteDay = {
    route, day, driver: `driver-${route}`, gate_out, sheet_loaded: { ...gate_out }, gate_in_filled: back, gate_in_empty: empties,
    gate_out_photo: `synthetic://${day}/${route}/gate-out`, gate_in_photo: `synthetic://${day}/${route}/gate-in`,
    cash_float_start: 1000, cash_float_end: 1000,
    slips, sheet: [], breakage: {}, transfers_in: {}, transfers_out: {}, expenses: [{ kind: "lunch", amount: 400 }], cash_short: 0, deposit: 0, cheques_registered: [],
  };

  const ok = opts.ok ?? [], bad = opts.bad ?? [];
  const slipAt = (j: number) => slips[j % slips.length];
  // ---- consistent exceptions (applied to slips and stock before the sheet and deposit are derived) ----
  for (const k of ok) {
    const s = slipAt(Math.floor(r() * slips.length));
    if (k === "partial_delivery") { const l = s.lines[0]; if (l.delivered > 1) { l.delivered -= 1; l.empties = Math.min(l.empties, l.delivered); rec.gate_in_filled["refill-19l"]! += 1; } }
    if (k === "extra_delivery") { const l = s.lines[0]; l.delivered += 1; l.empties += 1; rec.gate_in_filled["refill-19l"]! -= 1; }
    if (k === "breakage_recorded") { rec.gate_in_filled["refill-19l"]! -= 1; rec.breakage["refill-19l"] = (rec.breakage["refill-19l"] ?? 0) + 1; }
    if (k === "transfer_recorded") { rec.gate_in_filled["refill-19l"]! -= 2; rec.transfers_out["refill-19l"] = (rec.transfers_out["refill-19l"] ?? 0) + 2; }
    if (k === "cheque_registered") { s.cheque = { no: `CHQ${100000 + Math.floor(r() * 899999)}`, amount: 0 }; }
    if (k === "mixed_payment") { s.credit = 250; }
    if (k === "credit_sale") { s.credit = -1; } // marker: whole slip on credit
    if (k === "toll_with_receipt") rec.expenses.push({ kind: "toll", amount: 150, receipt: true });
    if (k === "cash_short_recorded") rec.cash_short += 50;
  }
  // settle slip payments to match totals after line edits
  for (const s of slips) {
    s.total_written = s.lines.reduce((a, l) => a + l.delivered * l.rate, 0);
    if (s.cheque) { s.cheque.amount = s.total_written; s.cash = 0; s.credit = 0; rec.cheques_registered.push({ ...s.cheque }); }
    else if (s.credit === -1) { s.credit = s.total_written; s.cash = 0; }
    else { s.credit = Math.min(s.credit, s.total_written); s.cash = s.total_written - s.credit; }
  }
  for (const k of ["refill-19l"] as SkuId[]) if ((rec.gate_in_filled[k] ?? 0) < 0) rec.gate_in_filled[k] = 0;
  rec.gate_in_empty = slips.reduce((a, s) => a + s.lines.reduce((b, l) => b + l.empties, 0), 0);
  // re-derive gate-out from the final stock picture so consistent cases balance exactly
  for (const k of SKUS) {
    const D = slips.reduce((a, s) => a + s.lines.filter((l) => l.sku === k).reduce((b, l) => b + l.delivered, 0), 0);
    const v = D + (rec.gate_in_filled[k] ?? 0) + (rec.breakage[k] ?? 0) + (rec.transfers_out[k] ?? 0) - (rec.transfers_in[k] ?? 0);
    if (v > 0 || rec.gate_out[k] !== undefined) { rec.gate_out[k] = v; rec.sheet_loaded[k] = v; }
  }
  const mkRow = (s: Slip): SheetRow => {
    const d: Counts = {}; for (const l of s.lines) d[l.sku] = (d[l.sku] ?? 0) + l.delivered;
    const mode = s.cheque ? "cheque" : s.credit === s.total_written && s.total_written > 0 ? "credit" : s.credit > 0 ? "mixed" : "cash";
    return { slip_no: s.slip_no, stop: s.stop, delivered: d, empties: s.lines.reduce((a, l) => a + l.empties, 0), amount: s.total_written, mode };
  };
  rec.sheet = slips.map(mkRow);
  const cash = slips.reduce((a, s) => a + s.cash, 0), recov = slips.reduce((a, s) => a + s.recovery, 0);
  rec.deposit = cash + recov - rec.expenses.reduce((a, e) => a + e.amount, 0) - rec.cash_short;

  // ---- inconsistent exceptions (each breaks exactly one independent record) ----
  const used = new Set<number>();
  const freshSlip = () => { let j; do { j = Math.floor(r() * slips.length); } while (used.has(j) && used.size < slips.length); used.add(j); return slips[j]; };
  for (const k of bad) {
    if (k === "slip_total_wrong") { const s = freshSlip(); s.total_written += 100; s.cash += 100; rec.sheet.find((x) => x.slip_no === s.slip_no)!.amount += 100; rec.deposit += 100; }
    if (k === "slip_sheet_qty") { const s = freshSlip(); const row = rec.sheet.find((x) => x.slip_no === s.slip_no)!; row.delivered["refill-19l"] = (row.delivered["refill-19l"] ?? 0) + 1; }
    if (k === "missing_slip") { const s = freshSlip(); rec.slips = rec.slips.filter((x) => x !== s); }
    if (k === "duplicate_slip") { const s = freshSlip(); rec.slips.push(JSON.parse(JSON.stringify(s))); }
    if (k === "gate_sheet") { rec.sheet_loaded["refill-19l"] = (rec.sheet_loaded["refill-19l"] ?? 0) + 1; }
    if (k === "unrecorded_loss") { rec.gate_in_filled["refill-19l"] = (rec.gate_in_filled["refill-19l"] ?? 0) - 1; }
    if (k === "deposit_short") { rec.deposit -= 200; }
    if (k === "cheque_unregistered") { const s = freshSlip(); s.cheque = { no: `CHQ${100000 + Math.floor(r() * 899999)}`, amount: s.cash }; rec.deposit -= s.cash; s.cash = 0; rec.sheet.find((x) => x.slip_no === s.slip_no)!.mode = "cheque"; }
    if (k === "toll_no_receipt") { rec.expenses.push({ kind: "toll", amount: 150 }); rec.deposit -= 150; }
    if (k === "no_signature") { freshSlip().signature = false; }
  }
  const expected_codes = [...new Set(bad.map((k) => EXPECTED_CODE[k as keyof typeof EXPECTED_CODE]))].sort();
  return { record: rec, truth: { route, day, planted_ok: ok, planted_bad: bad, expected_status: bad.length ? "hold" : "close", expected_codes } };
}

// A full day: several routes, each with a random mix of consistent and inconsistent exceptions.
export function generateDay(seed: number, day: string, routes = 6, pBad = 0.5) {
  const r = rng(seed * 7919 + 17);
  const out = [];
  for (let i = 0; i < routes; i++) {
    const ok = OK_KINDS.filter(() => r() < 0.35);
    const bad = r() < pBad ? [BAD_KINDS[Math.floor(r() * BAD_KINDS.length)]] : [];
    out.push(generateRouteDay(seed * 1000 + i, `R${i + 1}`, day, { ok: [...ok], bad }));
  }
  return out;
}

// Realistic day: the calibrated routes (R1..R3), closed days skipped, synthetic bottle volumes, per-customer rates and cash/credit mix.
export function generateRealDay(seed: number, day: string, weekday: string, pBad = 0.5) {
  const r = rng(seed * 7919 + 29);
  const out = [];
  for (const [i, route] of Object.keys((CAL as any).routes).entries()) {
    const profile = profileFor(route, weekday); if (!profile) continue;
    const ok = OK_KINDS.filter((k) => k !== "credit_sale" && r() < 0.35);
    const bad = r() < pBad ? [BAD_KINDS[Math.floor(r() * BAD_KINDS.length)]] : [];
    out.push(generateRouteDay(seed * 1000 + i, route, day, { ok: [...ok], bad, profile }));
  }
  return out;
}
