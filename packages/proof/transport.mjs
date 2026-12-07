import {observeStatus} from './observation.mjs';
import fs from 'node:fs';
// Transport adapter only; scoring and observations stay inside the original runners.
const original = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  let url = String(input);
  const proxy = process.env.PROXY_URL;
  if (proxy && process.env.JOB_PROXY_PORT && url.startsWith(`http://127.0.0.1:${process.env.JOB_PROXY_PORT}/`))
    url = proxy.replace(/\/$/, '') + new URL(url).pathname + new URL(url).search;
  const headers = new Headers(init.headers);
  const belongs = base => base && new URL(url).origin === new URL(base).origin;
  if (belongs(process.env.PW_URL)) {
    if (process.env.ADMIN_TOKEN) headers.set('x-admin-token', process.env.ADMIN_TOKEN);
    if (process.env.STOP_TOKEN && new URL(url).pathname.endsWith('/stop')) headers.set('authorization', `Bearer ${process.env.STOP_TOKEN}`);
  }
  if ((belongs(process.env.JOB_URL) || belongs(proxy)) && process.env.LAB_TOKEN)
    headers.set('authorization', `Bearer ${process.env.LAB_TOKEN}`);
  const pathname = new URL(url).pathname;
  const observing = (init.method ?? 'GET').toUpperCase() === 'GET' &&
    ((belongs(process.env.PW_URL) && (/\/(state|status|receipt)$/.test(pathname) || pathname === '/planner/inventory')) ||
     (belongs(process.env.JOB_URL) && /^\/(jobs-all|running|jobs\/)/.test(pathname)));
  try {
    if ((init.method ?? 'GET').toUpperCase() === 'POST' && process.env.SEAMS_RT6_SNAPSHOTS && belongs(process.env.PW_URL) && /^\/cycles\/RT6-[^/]+\/stop$/.test(pathname)) {
      const run_id = decodeURIComponent(pathname.split('/')[2]);
      let held_before_stop = null;
      try { const snap = await original(new URL('/admin/inventory?event=proof-event', url), {headers}); if (snap.ok) held_before_stop = await snap.json(); } catch {}
      fs.appendFileSync(process.env.SEAMS_RT6_SNAPSHOTS, JSON.stringify({run_id,event_id:'proof-event',held_before_stop})+'\n');
    }
    const call = () => original(url, { ...init, headers });
    const observedStatus = observing && pathname.endsWith('/status') && belongs(process.env.PW_URL);
    const observation = observedStatus ? await observeStatus(call) : null;
    const response = observation?.response ?? await call();
    if (observation && process.env.SEAMS_OBSERVATION_RAW)
      fs.appendFileSync(process.env.SEAMS_OBSERVATION_RAW, observation.responses.map(r=>JSON.stringify({path:pathname,...r})).join('\n')+'\n');
    if (observing) {
      if (!response.ok) throw Error(`observation HTTP ${response.status}`);
      const value = await response.clone().json();
      // Fault cases may disclose component errors inside an otherwise valid observation.
      // A top-level error means the observation itself failed.
      const workflowErrored = pathname.endsWith('/status') && value?.status === 'errored';
      if (!value || (value.error != null && !workflowErrored) || (pathname === '/planner/inventory' && (!Array.isArray(value.sockets) || typeof value.alarm_scheduled !== 'boolean')) ||
          (pathname.endsWith('/status') && typeof value.status !== 'string') ||
          (pathname.endsWith('/state') && !Array.isArray(value.tasks)) ||
          (belongs(process.env.JOB_URL) && /^\/(jobs-all|running)$/.test(pathname) && !Array.isArray(value)))
        throw Error('invalid observation response');
    }
    return response;
  } catch (error) {
    if (observing && process.env.SEAMS_OBSERVATION_RAW && error?.responses?.length)
      fs.appendFileSync(process.env.SEAMS_OBSERVATION_RAW, error.responses.map(r=>JSON.stringify({path:pathname,...r})).join('\n')+'\n');
    if (observing && process.env.SEAMS_OBSERVATION_ERRORS)
      fs.appendFileSync(process.env.SEAMS_OBSERVATION_ERRORS, JSON.stringify({path:pathname,error:String(error),responses:error?.responses ?? []})+'\n');
    throw error;
  }
};
