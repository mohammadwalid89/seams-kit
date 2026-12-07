// S&OP maths for Omega Water, ported from synthetic planning example T1 (§1.4b, §1.4e, §2.4a–c, §2.4e).
// Pure functions, no Cloudflare APIs: unit-tested against synthetic example's worked numbers (harness/sop.test.mjs).

// ---------- normal distribution ----------
// Inverse standard normal CDF (Acklam's rational approximation, |rel err| < 1.2e-9).
export function zOf(p: number): number {
  if (!(p > 0 && p < 1)) throw new Error(`zOf: p must be in (0,1), got ${p}`);
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425, hi = 1 - lo;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > hi) return -zOf(1 - p);
  const q = p - 0.5, r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

// ---------- forecast ----------
export interface FusionIn { stat: number; sigmaStat: number; submitted: number; biasRatio: number; sigmaMerchant: number; rho?: number }
export interface FusionOut { debiased: number; weightMerchant: number; fused: number; sigmaFused: number }
// synthetic example §1.4b: debiased precision weighting of a merchant's submitted forecast against the statistical one.
export function fuseForecast(i: FusionIn): FusionOut {
  const rho = i.rho ?? 0;
  const s2 = i.sigmaStat ** 2, m2 = i.sigmaMerchant ** 2, cov = rho * i.sigmaStat * i.sigmaMerchant;
  const debiased = i.submitted / i.biasRatio;
  const w = Math.min(1, Math.max(0, (s2 - cov) / (s2 + m2 - 2 * cov)));
  const fused = w * debiased + (1 - w) * i.stat;
  // variance of the weighted combination (reduces to (1/s2 + 1/m2)^-1 at the optimum when rho = 0)
  const varF = w * w * m2 + (1 - w) ** 2 * s2 + 2 * w * (1 - w) * cov;
  return { debiased, weightMerchant: w, fused, sigmaFused: Math.sqrt(varF) };
}

export interface IntradayIn { dayForecast: number; shareSoFar: number; observed: number; s0?: number }
// synthetic example §1.4e: intraday consumption with a shrunk arrival multiplier.
export function intradayRemaining(i: IntradayIn) {
  const s0 = i.s0 ?? 0.25;
  const m = i.observed / (i.shareSoFar * i.dayForecast);
  const w = i.shareSoFar / (i.shareSoFar + s0);
  const mHat = 1 + w * (m - 1);
  const remaining = (1 - i.shareSoFar) * i.dayForecast * mHat;
  return { multiplier: m, weight: w, multiplierShrunk: mHat, remaining, dayTotal: i.observed + remaining, naiveRemaining: Math.max(0, i.dayForecast - i.observed) };
}

// ---------- labour ----------
export interface SiteRates { wmPerOrder: number; perf: number; productiveShare: number; indirect: number; hoursPerFte?: number }
export const PRIME_WATER_RATES: SiteRates = { wmPerOrder: 4.2, perf: 0.95, productiveShare: 0.82, indirect: 0.18, hoursPerFte: 40 };
// synthetic example §2.4a: H_paid = W / (60 π) / ψ × (1 + ι)
export function paidHours(orders: number, r: SiteRates = PRIME_WATER_RATES): number {
  return (orders * r.wmPerOrder) / (60 * r.perf) / r.productiveShare * (1 + r.indirect);
}
export function fte(hours: number, r: SiteRates = PRIME_WATER_RATES) { return hours / (r.hoursPerFte ?? 40); }

export interface LabourIn { ordersP50: number; ordersP90: number; rates?: SiteRates }
export function labourRequirement(i: LabourIn) {
  const r = i.rates ?? PRIME_WATER_RATES;
  const h50 = paidHours(i.ordersP50, r), h90 = paidHours(i.ordersP90, r);
  const mu = fte(h50, r), p90 = fte(h90, r);
  return { paidHoursP50: h50, paidHoursP90: h90, fteP50: mu, fteP90: p90, sigmaFte: (p90 - mu) / zOf(0.9) };
}

export interface NewsvendorCosts { core: number; hold: number; flex: number; short: number }
export const DEFAULT_COSTS: NewsvendorCosts = { core: 22, hold: 12, flex: 30, short: 55 };
// synthetic example §2.4b: two-tier newsvendor. X = arranged capacity (core + committed flex), Y = core.
export function coreFlexSplit(mu: number, sigma: number, c: NewsvendorCosts = DEFAULT_COSTS) {
  if (!(c.short > c.flex && c.flex > c.hold && c.core > c.hold && c.core < c.flex)) throw new Error("newsvendor: costs must satisfy hold < core < flex < short");
  const qX = 1 - c.hold / (c.hold + c.short - c.flex);
  const qY = 1 - (c.core - c.hold) / (c.flex - c.hold);
  const X = mu + zOf(qX) * sigma, Y = mu + zOf(qY) * sigma;
  return { quantileArranged: qX, quantileCore: qY, arrangedFte: X, coreFte: Y, committedFlexFte: X - Y, pMissAboveArranged: 1 - qX };
}

// synthetic example §2.4c: heads to start so that `need` effective FTE are present in the target week.
export function headsToStart(need: number, weeksBefore: number, attrition: number, curve = [0.5, 0.7, 0.85, 1.0]) {
  const ell = curve[Math.min(weeksBefore, curve.length - 1)];
  const survival = (1 - attrition) ** weeksBefore;
  return { productivity: ell, survival, heads: Math.ceil(need / (ell * survival) - 1e-9) };
}

// ---------- allocation ----------
// synthetic example §2.4e is a MILP. At Omega Water's size (a few sites × a few streams) we solve it exactly by enumeration:
// each stream has a home site (binary choice) and overflow at a site is covered by overtime (premium) or by splitting
// part of one stream to another site (setup cost K). Exact for this structure; a HiGHS adapter replaces it at scale.
export interface Site { id: string; coreHours: number; otMax: number; otPremium: number }
export interface Stream { id: string; hours: number; cost: Record<string, number>; allowed?: string[] }
export interface AllocIn { sites: Site[]; streams: Stream[]; splitCost: number; shortCost?: number }
export interface Assignment { stream: string; site: string; hours: number }
export interface AllocOut { cost: number; assignments: Assignment[]; overtime: Record<string, number>; splits: string[]; shortHours: number; options: number }

export function allocate(inp: AllocIn): AllocOut {
  const short = inp.shortCost ?? 1e6;
  const siteIds = inp.sites.map(s => s.id);
  const choices = inp.streams.map(st => (st.allowed ?? siteIds).filter(s => st.cost[s] !== undefined));
  let best: AllocOut | null = null; let options = 0;
  const rec = (k: number, homes: string[]) => {
    if (k === inp.streams.length) {
      for (const plan of coverOverflow(inp, homes, short)) { options++; if (!best || plan.cost < best.cost - 1e-9) best = plan; }
      return;
    }
    for (const s of choices[k]) rec(k + 1, [...homes, s]);
  };
  rec(0, []);
  if (!best) throw new Error("allocate: no feasible plan");
  (best as AllocOut).options = options;
  return best;
}

function coverOverflow(inp: AllocIn, homes: string[], short: number): AllocOut[] {
  const load: Record<string, number> = {}; for (const s of inp.sites) load[s.id] = 0;
  inp.streams.forEach((st, k) => { load[homes[k]] += st.hours; });
  const base = inp.streams.reduce((a, st, k) => a + st.hours * st.cost[homes[k]], 0);
  const plans: AllocOut[] = [];
  // Option family 1: overtime (then shortage) at every over-full site.
  const ot: Record<string, number> = {}; let costOT = base, shortH = 0;
  for (const s of inp.sites) {
    const over = Math.max(0, load[s.id] - s.coreHours); const o = Math.min(over, s.otMax);
    ot[s.id] = o; costOT += o * s.otPremium; shortH += over - o; costOT += (over - o) * short;
  }
  const asg = inp.streams.map((st, k) => ({ stream: st.id, site: homes[k], hours: st.hours }));
  plans.push({ cost: costOT, assignments: asg, overtime: ot, splits: [], shortHours: shortH, options: 0 });
  // Option family 2: one split per over-full site — move its overflow of one stream to a site with spare core.
  for (const s of inp.sites) {
    const over = load[s.id] - s.coreHours; if (over <= 0) continue;
    inp.streams.forEach((st, k) => {
      if (homes[k] !== s.id) return;
      for (const t of inp.sites) {
        if (t.id === s.id || st.cost[t.id] === undefined) continue;
        if (st.allowed && !st.allowed.includes(t.id)) continue;
        const move = Math.min(over, st.hours); const spare = t.coreHours - load[t.id];
        if (spare < move) continue;
        let cost = base - move * st.cost[s.id] + move * st.cost[t.id] + inp.splitCost;
        let restShort = 0; const ot2: Record<string, number> = {};
        for (const u of inp.sites) {
          const l = load[u.id] + (u.id === t.id ? move : 0) - (u.id === s.id ? move : 0);
          const ov = Math.max(0, l - u.coreHours), o = Math.min(ov, u.otMax);
          ot2[u.id] = o; cost += o * u.otPremium + (ov - o) * short; restShort += ov - o;
        }
        const a2 = inp.streams.flatMap((x, j) => j === k
          ? [{ stream: x.id, site: s.id, hours: x.hours - move }, { stream: x.id, site: t.id, hours: move }].filter(a => a.hours > 0)
          : [{ stream: x.id, site: homes[j], hours: x.hours }]);
        plans.push({ cost, assignments: a2, overtime: ot2, splits: [`${st.id}:${s.id}->${t.id}:${move}`], shortHours: restShort, options: 0 });
      }
    });
  }
  return plans;
}

// The synthetic example §2.4e worked example, reused as Omega Water's default two-plant network for the demo.
export const ALPHA_ALLOC_FIXTURE: AllocIn = {
  sites: [
    { id: "A", coreHours: 6400, otMax: 1000, otPremium: 15 },
    { id: "B", coreHours: 4000, otMax: 1000, otPremium: 15 },
  ],
  streams: [
    { id: "M1", hours: 3800, cost: { A: 30, B: 34 } },
    { id: "M2", hours: 2900, cost: { A: 30, B: 31 } },
    { id: "M3", hours: 2600, cost: { B: 34 }, allowed: ["B"] },
  ],
  splitCost: 5000,
};
