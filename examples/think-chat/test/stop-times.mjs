// Stop reply times per family: nearest-rank median and p95 of `stop_ms` over rows with outcome "ran" that sent a stop.
// Read-only; it does not score (summarize.mjs does). Usage: node examples/think-chat/test/stop-times.mjs <results dir>
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('usage: stop-times.mjs <results dir>'); process.exit(2); }
const rank = (xs, p) => xs.length ? xs[Math.max(0, Math.ceil(p * xs.length) - 1)] : null;
console.log('| Family | Rows with a stop | Stop median (ms) | Stop p95 (ms) | Max (ms) |');
console.log('|---|---|---|---|---|');
for (const f of readdirSync(dir).filter(f => /^[a-z-]+\.[a-z-]+\.jsonl$/.test(f)).sort()) {
  const rows = readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  // A row that sent no stop (controls: stop_http 0, stop_ms 0) has no stop time: such a family prints n/a.
  const ms = rows.filter(r => r.outcome === 'ran' && typeof r.stop_ms === 'number' && r.stop_http !== 0).map(r => r.stop_ms).sort((a, b) => a - b);
  const fmt = v => v ?? 'n/a';
  console.log(`| ${f.replace(/\.jsonl$/, '')} | ${ms.length} | ${fmt(rank(ms, 0.5))} | ${fmt(rank(ms, 0.95))} | ${fmt(ms.at(-1))} |`);
}
