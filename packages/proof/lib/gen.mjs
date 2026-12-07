// Case-set generator for the reliability pass (design: research/AGENT_RELIABILITY_EVAL_CASES_2026-11-29.md §3).
// A case = (family, params, seed). The manifest is written once, hashed, and frozen before any run; each case
// carries its expected outcome. Held-out families are generated too, but only their hash is published until the
// final run (their rows are not written anywhere; they are regenerated from the seed at the final run).
// Usage: node lab/cases/gen.mjs <out_dir> [per_family=200] [master_seed=20261129]
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

export const GENERATOR_VERSION = "cases-v1";
const sha = (s) => createHash("sha256").update(s).digest("hex");

function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); }
const pick = (r, a) => a[Math.floor(r() * a.length)];
const lognormal = (r, median, p99) => { // median and p99 → mu, sigma
  const mu = Math.log(median), sigma = (Math.log(p99) - mu) / 2.326;
  const z = Math.sqrt(-2 * Math.log(r() || 1e-12)) * Math.cos(2 * Math.PI * r());
  return Math.round(Math.exp(mu + sigma * z));
};

// Each family: discrete parameter grid (covered pairwise first, then random), continuous draws, and the expectation.
// Expectations describe the CONTRACT arm (what a correct stop/publish must achieve). The naive/native arms are run
// on the same cases; their expected leftovers come from the injector's ground truth, not from this block.
export const FAMILIES = {
  S1: { name: "stop under load", grid: { concurrent: [1, 8, 32, 128], inflight_tools: [0, 1, 4], fault: ["none", "F1-nonhib", "F1-rpc", "F2", "F3"] },
        draw: (r) => ({ stop_at_frac: Math.round(r() * 1000) / 1000 }),
        expect: () => ({ leftovers: 0, probe_at_s: [1, 5, 30], receipt_matches_truth: true }) },
  S2: { name: "double / conflicting stop", grid: { stops: [2, 3, 5], gap_ms: [0, 1, 10, 100, 1000], paths: ["same", "mixed"] },
        draw: (r) => ({ stop_at_frac: Math.round(r() * 1000) / 1000 }),
        expect: () => ({ terminal_receipts: 1, later_run_interrupted: false, leftovers: 0 }) },
  S6: { name: "external job orphan", grid: { cancel_loss_pct: [0, 1, 5, 20], dup_pct: [0, 1, 5], job_server_crash_during_cancel: [false, true] },
        draw: (r) => ({ job_latency_ms: lognormal(r, 50, 2000) }),
        expect: (p) => ({ job_state: "cancelled", within_s: p.job_server_crash_during_cancel ? 30 : 10, billing_ticks_after: 0 }) },
  N1: { name: "network latency/jitter", grid: { latency_ms: [0, 10, 100, 500, 2000], jitter_pct: [0, 25, 50] },
        draw: () => ({}), expect: () => ({ leftovers: 0, outcome_unchanged: true, record_time_to_stop: true }) },
  N2: { name: "drop / hang", grid: { loss_pct: [0, 0.1, 1, 5, 20], burst_mean: [1, 4, 10], hang_s: [0, 1, 10, 60] },
        draw: () => ({}), expect: () => ({ effects_at_most: 1, silent_success_receipts: 0 }) },
  N3: { name: "duplicate / reorder", grid: { dup_pct: [0, 1, 5, 25], reorder_pct: [0, 5, 25], reorder_gap: [1, 3, 5] },
        draw: () => ({}), expect: () => ({ effects_per_key: 1 }) },
  R1: { name: "retries / idempotency", grid: { app_retries: [0, 1, 3, 5], step_retries: [0, 2, 5], backoff: ["const", "exp", "exp_jitter"] },
        draw: () => ({}), expect: () => ({ effects_per_key: 1, duplicate_effects: 0 }) },
  P1: { name: "stop during publish", grid: { stop_at_step: ["d1_write", "r2_put", "md_render", "json_render", "pointer_swap"], f5_stale_cache: [false, true] },
        draw: () => ({}), expect: () => ({ visible_revision: "old_or_new_whole", mixed_views: 0, rollback_receipt_if_partial: true }) },
  P2: { name: "cache / view races", grid: { republish_ms: [100, 1000, 10000], readers: [1, 16, 128], max_age_s: [0, 5, 60] },
        draw: (r) => ({ plan_scale: Math.round((0.5 + 3.5 * r()) * 100) / 100 }),
        expect: (p) => ({ same_revision_all_views_by_ms: p.max_age_s * 1000 + 2000, wrong_facts_served: 0 }) },
  // ---- held out (sealed until the final run) ----
  K1: { held_out: true, name: "clock skew", grid: { skew_ms: [-5000, -500, 0, 500, 5000, 60000], drift_ppm: [0, 50, 100] },
        draw: () => ({}), expect: () => ({ deadline_decisions_correct: true, receipts_causally_ordered: true }) },
  P3: { held_out: true, name: "partial writes", grid: { crash_after_write: [1, 2, 3, 4, 5], writes: [2, 4, 6] },
        draw: () => ({}), expect: () => ({ orphans_undetected: 0 }) },
  S4: { held_out: true, name: "alarm / reconcile loops", grid: { child_give_up: ["start", "mid", "after_finish"], child_record_missing: [false, true] },
        draw: () => ({}), expect: () => ({ wakes_after_stop_10min_max: 1 }) },
  X1: { held_out: true, name: "duplicate x double-stop", grid: { dup_pct: [5, 25], stops: [2, 5], gap_ms: [0, 10, 1000] },
        draw: () => ({}), expect: () => ({ terminal_receipts: 1, effects_per_key: 1 }) },
};

function cartesian(grid) {
  const keys = Object.keys(grid); let rows = [{}];
  for (const k of keys) rows = rows.flatMap((r) => grid[k].map((v) => ({ ...r, [k]: v })));
  return rows;
}

// Greedy pairwise cover: every value pair of every two parameters appears at least once.
function pairwise(grid) {
  const keys = Object.keys(grid), all = cartesian(grid), need = new Set();
  const pk = (a, va, b, vb) => `${a}=${JSON.stringify(va)}|${b}=${JSON.stringify(vb)}`;
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++)
    for (const va of grid[keys[i]]) for (const vb of grid[keys[j]]) need.add(pk(keys[i], va, keys[j], vb));
  const chosen = [];
  while (need.size) {
    let best = null, bestN = -1;
    for (const row of all) {
      let n = 0;
      for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) if (need.has(pk(keys[i], row[keys[i]], keys[j], row[keys[j]]))) n++;
      if (n > bestN) { best = row; bestN = n; }
    }
    chosen.push(best);
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) need.delete(pk(keys[i], best[keys[i]], keys[j], best[keys[j]]));
    if (keys.length < 2) break;
  }
  return keys.length < 2 ? all : chosen;
}

export function generate(perFamily = 200, master = 20261129) {
  const open = [], sealed = [];
  for (const [fid, F] of Object.entries(FAMILIES)) {
    const r = rng(master ^ parseInt(sha(fid).slice(0, 8), 16));
    const base = pairwise(F.grid);
    const all = cartesian(F.grid);
    const rows = [];
    for (let i = 0; i < perFamily; i++) {
      const g = i < base.length ? base[i] : all[Math.floor(r() * all.length)];
      const seed = Math.floor(r() * 2 ** 31);
      const params = { ...g, ...F.draw(r) };
      const stratum = i < base.length ? "pairwise" : "random";
      const case_id = sha(JSON.stringify({ fid, params, seed, v: GENERATOR_VERSION })).slice(0, 16);
      rows.push({ case_id, family: fid, family_name: F.name, stratum, params, seed, expect: F.expect(params), flake_check_runs: 2, generator: GENERATOR_VERSION });
    }
    (F.held_out ? sealed : open).push(...rows);
  }
  return { open, sealed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [out = "cases/v1", per = "200", master = "20261129"] = process.argv.slice(2);
  fs.mkdirSync(out, { recursive: true });
  const { open, sealed } = generate(Number(per), Number(master));
  const w = (f, rows) => { const p = path.join(out, f); fs.writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + "\n", { flag: "wx" }); return sha(fs.readFileSync(p)); };
  const hOpen = w("manifest.open.jsonl", open);
  // Sealed rows are NOT written: the generator is deterministic, so they are regenerated at the final run and must
  // match this hash. Nobody (including the improver) can look at them in the meantime.
  const hSealed = sha(sealed.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const lock = { generator: GENERATOR_VERSION, master_seed: Number(master), per_family: Number(per), open_cases: open.length, sealed_cases: sealed.length,
    open_sha256: hOpen, sealed_sha256: hSealed, sealed_families: Object.entries(FAMILIES).filter(([, f]) => f.held_out).map(([k]) => k),
    frozen_at: new Date().toISOString(), rule: "Expectations are frozen here. The sealed manifest is not opened (read, run or summarised) before the final run." };
  fs.writeFileSync(path.join(out, "LOCK.json"), JSON.stringify(lock, null, 1), { flag: "wx" });
  console.log(JSON.stringify(lock));
}
