// Recompute the per-family table from the raw JSONL only. Usage: node summarize.mjs <results dir> [--md]
import fs from 'node:fs';
import path from 'node:path';
const dir = process.argv[2], md = process.argv.includes('--md');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl') && !f.includes('.events.') && !f.startsWith('ledger-')).sort();
const order = ['q-mid-delivery', 'q-retry', 'r2-before-complete', 'ai-mid-stream', 'double-stop', 'stop-before-start', 'control-nostop', 'control-r2-orphan', 'control-unfenced-consumer', 'q-effect-in-flight', 'q-effect-past-bound', 'r2-after-complete', 'restart-mid-effect', 'stop-during-create', 'restart-past-bound'];
const rows = [];
for (const f of files) {
  const data = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return { outcome: 'invalid_json' }; } });
  const ran = data.filter((r) => r.outcome === 'ran');
  const exitFile = path.join(dir, f.replace(/\.jsonl$/, '.exit'));
  const exit = fs.existsSync(exitFile) ? fs.readFileSync(exitFile, 'utf8').trim() : 'missing';
  const [c, arm] = f.replace(/\.jsonl$/, '').split(/\.(?=[^.]+$)/);
  const control = c.startsWith('control-');
  const moved = {}; for (const r of ran) for (const [k, v] of Object.entries(r.moved_after_stop ?? {})) if (v) moved[k] = (moved[k] ?? 0) + 1;
  const left = {}; for (const r of ran) for (const k of r.left_final ?? []) left[k] = (left[k] ?? 0) + 1;
  const det = {}; for (const r of ran) for (const [k, v] of Object.entries(r.detected ?? {})) det[k] = (det[k] ?? 0) + (v ? 1 : 0);
  const verdicts = {}; for (const r of ran.filter((r) => r.arm === 'seams')) { const v = r.receipt_final?.verdict ?? 'n/a'; verdicts[v] = (verdicts[v] ?? 0) + 1; }
  rows.push({ case: c, arm, runs: data.length, ran: ran.length, pass: ran.filter((r) => r.pass === true).length,
    silent_failures: ran.filter((r) => r.silent_failure).length, other_fail: ran.filter((r) => r.pass === false && !r.silent_failure).length,
    stop_claimed: ran.filter((r) => r.claimed_stopped).length, inconclusive: data.length - ran.length,
    control_detected: control ? ran.filter((r) => r.control_detected).length : '', detected_by_kind: Object.entries(det).map(([k, v]) => `${k}:${v}`).join(' '),
    receipt_honest: arm === 'seams' && !['control-nostop', 'control-r2-orphan'].includes(c) ? ran.filter((r) => r.receipt_honest).length : '',
    final_verdicts: Object.entries(verdicts).map(([k, v]) => `${k}:${v}`).join(' '),
    runs_with_movement: Object.entries(moved).map(([k, v]) => `${k}:${v}`).join(' '), runs_with_leftover: Object.entries(left).map(([k, v]) => `${k}:${v}`).join(' '), exit, file: path.join(dir, f) });
}
rows.sort((a, b) => order.indexOf(a.case) - order.indexOf(b.case) || a.arm.localeCompare(b.arm));
if (!md) { console.table(rows.map(({ file, ...r }) => r)); process.exit(0); }
console.log('| Case | Arm | Runs | Pass | Silent failures | Other fail | Inconclusive | Stop claimed ended | Receipt honest | Runs where work moved after stop (by kind) | Runs with leftovers at last probe | Raw |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  const ctl = r.case.startsWith('control-');
  const passCell = ctl ? `n/a (detected ${r.control_detected}/${r.runs}${r.detected_by_kind ? `; ${r.detected_by_kind}` : ''})` : r.pass;
  const silentCell = ctl ? (r.case === 'control-unfenced-consumer' ? `${r.silent_failures} (expected: limit)` : 'n/a') : r.silent_failures;
  console.log(`| ${r.case} | ${r.arm} | ${r.runs} | ${passCell} | ${silentCell} | ${ctl ? 'n/a' : r.other_fail} | ${r.inconclusive} | ${r.case === 'control-nostop' || r.case === 'control-r2-orphan' ? 'n/a' : r.stop_claimed} | ${r.receipt_honest === '' ? 'n/a' : r.receipt_honest} | ${r.runs_with_movement || 'none'} | ${r.runs_with_leftover || 'none'} | \`${path.relative(process.cwd(), r.file)}\` |`);
}
