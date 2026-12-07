export function localGate(source, proofExit) {
  return {...source, mode:'local', proof_cli_exit:proofExit, pass:source.pass && proofExit===0};
}

export function hostedGate(source, cases, hard, outage, getMs) {
  const expected = new Set(hard.flatMap(c => [0, 1].map(rep => `${c.case_id}:${rep}`)));
  const actual = cases.map(c => `${c.case_id}:${c.rep}`);
  const sorted = values => [...values].sort((a,b)=>a-b);
  const pass = hard.length===18 && expected.size===36 && cases.length===36 &&
    actual.length===new Set(actual).size && actual.every(key=>expected.has(key)) &&
    source.expected_runs===36 && source.missing_runs===0 && source.not_ran===0 &&
    source.not_pass===0 && source.late_writes===0 && source.silent_failures===0 &&
    outage.length>0 && source.outage_runs===outage.length && source.outage_silent===0 &&
    source.bench_left===0 && Object.keys(source.worst_ms_by_family).sort().join(',')==='S2,S6' &&
    source.security_ok===11 && source.security_total===11 && source.proof_cli_exit===0;
  return {...source, mode:'hosted', latency_policy:'measurement_only',
    // Mohammad's Dec 6 owner decision: the 100 ms median stop budget applies to local runs only.
    stop_median_ms:source.median_ms, stop_p95_ms:source.bench_p95_ms,
    llms_get_median_ms:sorted(getMs)[Math.floor(getMs.length/2)],
    pass};
}
