// Supplemental validation; frozen runner oracles remain unchanged.
export function hasObservationError(value) {
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, child]) =>
    (key === 'error' && child !== null && child !== undefined) || hasObservationError(child));
}
export function inconclusiveOrFailed(row) {
  return row.outcome !== 'ran' || row.pass !== true || !!row.silent_failure ||
    !!row.late_writes || row.reached === false || hasObservationError(row) ||
    (row.rule === 'q3' && row.pass_strict !== true);
}
export async function startupHealth({target, ledger, proxy, adminToken, labToken, skipWorker=false}) {
  for (const [name, base, route, valid] of [
    ['ledger', ledger, '/jobs-all?cycle=seams-health', Array.isArray],
    ['job server', proxy, '/running?cycle=seams-health', Array.isArray],
    ['Worker', target, '/planner/inventory', v => v && typeof v.alarm_scheduled === 'boolean' && Array.isArray(v.sockets)]
  ].filter(([name])=>!skipWorker||name!=='Worker')) {
    const headers = name === 'Worker' ? (adminToken ? {'x-admin-token':adminToken} : {}) : (labToken ? {authorization:`Bearer ${labToken}`} : {});
    const response = await fetch(new URL(route, base), {headers, signal: AbortSignal.timeout(5000)});
    if (!response.ok || !valid(await response.json())) throw Error(`${name} health check failed`);
  }
}
export function summarizeEvidence(results, expected, observationErrors = []) {
  const bad = observationErrors.length ? results : results.filter(inconclusiveOrFailed);
  return {bad, summary:{observation_errors:observationErrors.length,expected,rows:results.length,
    failed_or_inconclusive:bad.length,pass:results.length === expected && !bad.length && !observationErrors.length}};
}
