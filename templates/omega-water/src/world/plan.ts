// Omega Water weekly plan in the synthetic operating units: 19 L bottles and PKR.
// Demand by route and weekday comes from the synthetic calibration; capacity numbers the data does not give
// are explicit ASSUMPTIONS (listed in ASSUMPTIONS and echoed into every plan) for this synthetic scenario.
import CAL from "./calibration.json" with { type: "json" };
import { zOf } from "../sop.js";

export const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export interface Assumptions {
  truck_capacity_19l: number;     // filled 19 L bottles one truck carries per trip
  trips_per_route_day: number;    // trips a route's truck can do in a day
  filling_rate_per_hour: number;  // bottles the filling line fills per hour
  filling_hours_per_day: number;  // one shift
  empties_return_days: number;    // days a customer holds a bottle before it comes back empty
  service_level: number;          // target chance that a day's load covers that day's demand
}
export const ASSUMPTIONS: Assumptions = {
  truck_capacity_19l: 120, trips_per_route_day: 1, filling_rate_per_hour: 60, filling_hours_per_day: 8, empties_return_days: 7, service_level: 0.95,
};

export interface RouteDayPlan { route: string; day: string; p50: number; sd: number; load: number; trucks: number; revenue_p50_pkr: number }
export interface WeekPlan {
  week: string; assumptions: Assumptions; routes: RouteDayPlan[];
  days: { day: string; p50: number; load: number; filling_hours: number; over_filling: boolean }[];
  totals: { bottles_p50: number; load: number; revenue_p50_pkr: number; trucks_route_days: number; filling_hours: number; float_bottles: number; days_over_filling: number };
  decisions: { id: string; status: string; options: string[]; condition: string }[];
}

const avgRate = (mix: Record<string, number>) => { let s = 0, w = 0; for (const [k, v] of Object.entries(mix)) { s += Number(k) * v; w += v; } return s / w; };

/** Weekly plan from the calibration. `scale` lets the same logic run on a bigger or smaller synthetic business. */
export function weekPlan(week: string, opts: { scale?: number; assumptions?: Partial<Assumptions> } = {}): WeekPlan {
  const A = { ...ASSUMPTIONS, ...(opts.assumptions ?? {}) }, k = opts.scale ?? 1, z = zOf(A.service_level);
  const routes: RouteDayPlan[] = [];
  for (const [route, R] of Object.entries((CAL as any).routes) as [string, any][]) {
    const rate = avgRate(R.rate_mix_19l);
    const cv = R.bottles_19l.sd / R.bottles_19l.mean;
    for (const day of WEEK) {
      if ((CAL as any).week.closed.includes(day) || (R.closed_extra ?? []).includes(day)) continue;
      const p50 = (R.weekday_mean[day] ?? R.bottles_19l.mean) * k, sd = cv * p50;
      const load = Math.ceil(p50 + z * sd);
      routes.push({ route, day, p50: Math.round(p50 * 10) / 10, sd: Math.round(sd * 10) / 10, load, trucks: Math.ceil(load / (A.truck_capacity_19l * A.trips_per_route_day)), revenue_p50_pkr: Math.round(p50 * rate) });
    }
  }
  const cap = A.filling_rate_per_hour * A.filling_hours_per_day;
  const days = WEEK.map((day) => {
    const rs = routes.filter((r) => r.day === day);
    const p50 = rs.reduce((a, r) => a + r.p50, 0), load = rs.reduce((a, r) => a + r.load, 0);
    return { day, p50: Math.round(p50 * 10) / 10, load, filling_hours: Math.round((load / A.filling_rate_per_hour) * 10) / 10, over_filling: load > cap };
  });
  const sumP50 = days.reduce((a, d) => a + d.p50, 0);
  // bottles in customers' hands at any time ≈ daily deliveries × days held; plus one day's load in the plant and on trucks
  const float = Math.ceil((sumP50 / WEEK.length) * A.empties_return_days + Math.max(...days.map((d) => d.load)));
  const totals = {
    bottles_p50: Math.round(sumP50), load: days.reduce((a, d) => a + d.load, 0), revenue_p50_pkr: routes.reduce((a, r) => a + r.revenue_p50_pkr, 0),
    trucks_route_days: routes.reduce((a, r) => a + r.trucks, 0), filling_hours: Math.round(days.reduce((a, d) => a + d.filling_hours, 0) * 10) / 10,
    float_bottles: float, days_over_filling: days.filter((d) => d.over_filling).length,
  };
  const over = days.filter((d) => d.over_filling);
  const extraTruck = routes.filter((r) => r.trucks > 1);
  const decisions = [
    { id: `${week}-filling`, status: over.length ? "decision needed" : "no action",
      options: over.length ? ["Fill the day before", "Second filling shift", "Cap orders and move to next day"] : [],
      condition: over.length ? `filling over one shift on ${over.map((d) => d.day).join(", ")}` : `filling fits one shift every day (${cap} bottles)` },
    { id: `${week}-trucks`, status: extraTruck.length ? "decision needed" : "no action",
      options: extraTruck.length ? ["Second trip", "Borrow a truck from a lighter route"] : [],
      condition: extraTruck.length ? `${extraTruck.map((r) => `${r.route} ${r.day}`).join(", ")} need more than one truckload` : "one truckload per route-day covers the service level" },
  ];
  return { week, assumptions: A, routes, days, totals, decisions };
}
