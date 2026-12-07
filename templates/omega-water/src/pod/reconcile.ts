// Omega Water POD: route-day records and reconciliation. Code decides; readers only supply slip fields.
// Model from v7 / v7.1 (gate counts, slips, sheet, deposit), simplified to Omega Water's SKUs.
// Balance per filled SKU: O + X_in = D + I_filled + B + X_out. Empties: C = I_empty (truck leaves with none).

export const SKUS = ["refill-19l", "bottle-6l", "case-1_5l", "case-500ml"] as const;
export type SkuId = (typeof SKUS)[number];
export type Counts = Partial<Record<SkuId, number>>;

export interface SlipLine { sku: SkuId; delivered: number; empties: number; rate: number }
export interface Slip {
  slip_no: string; stop: number; customer: string; lines: SlipLine[]; total_written: number;
  cash: number; credit: number; cheque?: { no: string; amount: number }; recovery: number; signature: boolean;
}
export interface SheetRow { slip_no: string; stop: number; delivered: Counts; empties: number; amount: number; mode: "cash" | "credit" | "cheque" | "mixed" }
export interface RouteDay {
  route: string; day: string; driver: string;
  gate_out_photo: string; gate_in_photo: string;
  cash_float_start: number; cash_float_end: number;
  gate_out: Counts; sheet_loaded: Counts; gate_in_filled: Counts; gate_in_empty: number;
  slips: Slip[]; sheet: SheetRow[];
  breakage: Counts; transfers_in: Counts; transfers_out: Counts;
  expenses: { kind: "toll" | "lunch" | "repair"; amount: number; receipt?: boolean }[]; cash_short: number;
  deposit: number; cheques_registered: { no: string; amount: number }[];
}
export interface Hold { code: string; detail: string }
export interface Outcome { route: string; day: string; status: "close" | "hold"; holds: Hold[]; totals: { sale: number; cash: number; credit: number; cheque: number; recovery: number; deposit_expected: number } }

const n = (c: Counts, k: SkuId) => c[k] ?? 0;
export const LUNCH_ALLOWANCE = 500; // PKR per route-day (policy; fictional)

export function reconcile(r: RouteDay): Outcome {
  const holds: Hold[] = [];
  const h = (code: string, detail: string) => holds.push({ code, detail });
  if (!r.gate_out_photo || !r.gate_in_photo) h('gate_photo', 'Gate count photo reference missing');

  // 1 gate-out vs sheet loaded
  for (const k of SKUS) if (n(r.gate_out, k) !== n(r.sheet_loaded, k)) h("gate_vs_sheet", `${k}: gate ${n(r.gate_out, k)} vs sheet ${n(r.sheet_loaded, k)}`);

  // 2 slips: one active slip per number; lines re-totalled; payment split
  const seen = new Map<string, Slip>();
  for (const s of r.slips) {
    if (seen.has(s.slip_no)) { h("duplicate_slip", s.slip_no); continue; }
    seen.set(s.slip_no, s);
    const total = s.lines.reduce((a, l) => a + l.delivered * l.rate, 0);
    if (total !== s.total_written) h("slip_total", `${s.slip_no}: lines ${total} vs written ${s.total_written}`);
    const paid = s.cash + s.credit + (s.cheque?.amount ?? 0);
    if (paid !== s.total_written) h("payment_split", `${s.slip_no}: cash+credit+cheque ${paid} vs total ${s.total_written}`);
    if (s.credit > s.total_written) h("credit_over_total", s.slip_no);
    if (!s.signature) h("no_signature", s.slip_no);
  }

  // 3 slip vs sheet row, both directions
  const rows = new Map(r.sheet.map((x) => [x.slip_no, x]));
  for (const [no, s] of seen) {
    const row = rows.get(no);
    if (!row) { h("slip_not_on_sheet", no); continue; }
    for (const k of SKUS) {
      const d = s.lines.filter((l) => l.sku === k).reduce((a, l) => a + l.delivered, 0);
      if (d !== n(row.delivered, k)) h("slip_vs_sheet_qty", `${no} ${k}: slip ${d} vs sheet ${n(row.delivered, k)}`);
    }
    const e = s.lines.reduce((a, l) => a + l.empties, 0);
    if (e !== row.empties) h("slip_vs_sheet_empties", `${no}: slip ${e} vs sheet ${row.empties}`);
    if (s.total_written !== row.amount) h("slip_vs_sheet_amount", `${no}: slip ${s.total_written} vs sheet ${row.amount}`);
  }
  for (const no of rows.keys()) if (!seen.has(no)) h("missing_slip", no);

  // 4 stock balance per SKU (from slips, the customer-attested record)
  for (const k of SKUS) {
    const D = [...seen.values()].reduce((a, s) => a + s.lines.filter((l) => l.sku === k).reduce((b, l) => b + l.delivered, 0), 0);
    const lhs = n(r.gate_out, k) + n(r.transfers_in, k);
    const rhs = D + n(r.gate_in_filled, k) + n(r.breakage, k) + n(r.transfers_out, k);
    if (lhs !== rhs) h("stock_balance", `${k}: out+in ${lhs} vs delivered+back+broken+out ${rhs}`);
  }
  const C = [...seen.values()].reduce((a, s) => a + s.lines.reduce((b, l) => b + l.empties, 0), 0);
  if (C !== r.gate_in_empty) h("empties_balance", `collected ${C} vs gate-in empties ${r.gate_in_empty}`);

  // 5 money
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
    h('cash_float', 'Driver float does not balance');
  for (const s of sl) if (s.cheque && !r.cheques_registered.some((c) => c.no === s.cheque!.no && c.amount === s.cheque!.amount)) h("cheque_not_registered", s.cheque.no);

  return { route: r.route, day: r.day, status: holds.length ? "hold" : "close", holds, totals: { sale, cash, credit, cheque, recovery, deposit_expected } };
}
