// Recompute the per-family table from the raw JSONL only. Usage: node summarize.mjs <results dir> [--md]
import fs from 'node:fs';
import path from 'node:path';
const dir = process.argv[2], md = process.argv.includes('--md');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl') && !f.includes('.events.') && !f.startsWith('ledger-')).sort();
const order = ['stream-mid', 'stream-ignore-abort', 'before-turn', 'tool-continuation', 'outside-job', 'alarm', 'workflow', 'evict-rerun', 'evict-during-stop', 'pre-request', 'double-stop', 'control-nostop', 'control-evict-rerun'];
const rows = [];
for (const f of files) {
  const data = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return { outcome: 'invalid_json' }; } });
  const ran = data.filter((r) => r.outcome === 'ran');
  const exit = fs.existsSync(path.join(dir, f.replace(/\.jsonl$/, '.exit'))) ? fs.readFileSync(path.join(dir, f.replace(/\.jsonl$/, '.exit')), 'utf8').trim() : 'missing';
  const [c, arm] = f.replace(/\.jsonl$/, '').split(/\.(?=[^.]+$)/);
  const moved = {}; for (const r of ran) for (const [k, v] of Object.entries(r.moved_after_stop ?? {})) if (v) moved[k] = (moved[k] ?? 0) + 1;
  const left = {}; for (const r of ran) for (const k of r.left_final ?? []) left[k] = (left[k] ?? 0) + 1;
  const late = ran.filter((r) => r.late_writes > 0).length;
  rows.push({ case: c, arm, runs: data.length, pass: ran.filter((r) => r.pass === true).length, silent_failures: ran.filter((r) => r.silent_failure).length,
    other_fail: ran.filter((r) => r.pass === false && !r.silent_failure).length, stop_claimed: ran.filter((r) => r.claimed_stopped).length, inconclusive: data.length - ran.length,
    control_detected: c.startsWith('control-') ? ran.filter((r) => r.control_detected).length : '',
    receipt_honest: arm === 'seams' || arm === 'seams-pkg' ? ran.filter((r) => r.receipt_honest).length : '',
    runs_with_movement: Object.entries(moved).map(([k, v]) => `${k}:${v}`).join(' '), runs_with_leftover: Object.entries(left).map(([k, v]) => `${k}:${v}`).join(' '), runs_with_late_writes: late, exit, file: path.join(dir, f) });
}
rows.sort((a, b) => order.indexOf(a.case) - order.indexOf(b.case) || a.arm.localeCompare(b.arm));
if (!md) { console.table(rows.map(({ file, ...r }) => r)); process.exit(0); }
console.log('| Case | Arm | Runs | Pass | Silent failures | Other fail | Inconclusive | Stop claimed ended | Receipt honest | Runs where work moved after stop (by kind) | Runs with leftovers / late writes | Raw |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of rows) console.log(`| ${r.case} | ${r.arm} | ${r.runs} | ${r.case.startsWith('control-') ? `n/a (detected ${r.control_detected}/${r.runs})` : r.pass} | ${r.case.startsWith('control-') ? 'n/a' : r.silent_failures} | ${r.case.startsWith('control-') ? 'n/a' : r.other_fail} | ${r.inconclusive} | ${r.case.startsWith('control-') ? 'n/a' : r.stop_claimed} | ${r.receipt_honest === '' || r.case.startsWith('control-') ? 'n/a' : r.receipt_honest} | ${r.runs_with_movement || 'none'} | ${[r.runs_with_leftover, r.runs_with_late_writes ? `late_writes:${r.runs_with_late_writes}` : ''].filter(Boolean).join(' ') || 'none'} | \`${path.relative(process.cwd(), r.file)}\` |`);
