// Test-only witness: posts what actually ran to the case runner's own HTTP
// listener (WITNESS_URL, 127.0.0.1 only), outside workerd. The runner stamps
// each event on arrival; `t` is the Worker's own clock at the event.
// Without WITNESS_URL nothing is sent.
export function witness(url: string | undefined, run: string, kind: string, data: Record<string, unknown> = {}): Promise<void> {
  if (!url || !run) return Promise.resolve();
  return fetch(`${url}/event`, { method: 'POST', body: JSON.stringify({ run, kind, t: Date.now(), ...data }) })
    .then(r => { void r.body?.cancel(); }, () => {});
}
