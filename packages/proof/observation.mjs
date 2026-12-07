/** Independent status observation retries a transient Workflows error at most three times. */
export const STATUS_OBSERVATION_ATTEMPTS = 3;
export async function observeStatus(fetchStatus, wait = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  const responses = [];
  for (let attempt = 1; attempt <= STATUS_OBSERVATION_ATTEMPTS; attempt++) {
    const response = await fetchStatus();
    const raw = await response.clone().text();
    responses.push({attempt, status: response.status, body: raw});
    let value;
    try { value = JSON.parse(raw); } catch { throw Object.assign(Error(response.ok ? 'invalid observation response' : `observation HTTP ${response.status}`), {responses}); }
    // Cloudflare Workflows reports a failed instance as {status:'errored', error:{name,message}}: the error there is the
    // workflow's own terminal state, not a failed observation, so it is accepted as a valid status.
    if (response.ok && value && typeof value.status === 'string' && (value.error == null || value.status === 'errored')) return {response, responses};
    if (!(response.ok && value?.error != null && attempt < STATUS_OBSERVATION_ATTEMPTS))
      throw Object.assign(Error(response.ok ? 'invalid observation response' : `observation HTTP ${response.status}`), {responses});
    await wait(100 * attempt);
  }
  throw Object.assign(Error(response.ok ? 'invalid observation response' : `observation HTTP ${response.status}`), {responses});
}
