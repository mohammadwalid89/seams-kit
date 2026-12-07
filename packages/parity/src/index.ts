import { record, type TelemetryEnv } from '@seams/telemetry';
export interface Claim { key: string; value: number; unit: string; label: string }
export interface Revision { revision: string; published_at: string; claims: Claim[] }
export interface View { revision: string; claims: (Claim & { declared_unit?: string })[] }
export const schema = `CREATE TABLE IF NOT EXISTS seams_publication (id INTEGER PRIMARY KEY CHECK(id=1), revision TEXT NOT NULL, document TEXT NOT NULL, html TEXT NOT NULL, md TEXT NOT NULL, json TEXT NOT NULL)`;
const esc = (s: string) => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/\|/g,'&#124;').replace(/\n/g,'&#10;').replace(/\r/g,'&#13;');
const unesc = (s: string) => s.replace(/&#13;/g,'\r').replace(/&#10;/g,'\n').replace(/&#124;/g,'|').replace(/&quot;/g,'"').replace(/&gt;/g,'>').replace(/&lt;/g,'<').replace(/&amp;/g,'&');
export function renderHTML(r: Revision): string {
 return `<!doctype html><meta charset="utf-8"><span data-revision>${esc(r.revision)}</span><table>${r.claims.map(c => `<tr><th>${esc(c.label)}</th><td data-claim="${esc(c.key)}" data-unit="${esc(c.unit)}">${c.value} ${esc(c.unit)}</td></tr>`).join('')}</table>`;
}
export function renderMD(r: Revision): string { return `revision: ${r.revision}\n\n| key | value | unit | label |\n|---|---|---|---|\n` + r.claims.map(c=>`| ${esc(c.key)} | ${c.value} | ${esc(c.unit)} | ${esc(c.label)} |`).join('\n'); }
export function renderJSON(r: Revision): string { return JSON.stringify(r); }
export function fromHTML(s: string): View {
 return { revision: unesc(s.match(/<span data-revision>([^<]*)<\/span>/)?.[1] ?? ''), claims: [...s.matchAll(/<th>([^<]*)<\/th><td data-claim="([^"]*)" data-unit="([^"]*)">([^<]*)<\/td>/g)].map(([,label,key,unit,text])=>{ const m=text.match(/^(-?[\d.eE+\-]+) (.*)$/); return {key:unesc(key),unit:unesc(m?.[2] ?? ''),declared_unit:unesc(unit),label:unesc(label),value:Number(m?.[1] ?? NaN)}; }) };
}
export function fromMD(s: string): View { return {revision:s.match(/^revision: (.+)$/m)?.[1] ?? '', claims:[...s.matchAll(/^\| (.*?) \| (-?[\d.eE+\-]+) \| (.*?) \| (.*?) \|$/gm)].map(([,key,value,unit,label])=>({key:unesc(key),value:Number(value),unit:unesc(unit),label:unesc(label)}))}; }
export function fromJSON(s: string): View { return JSON.parse(s); }
/** Claim-level coverage, duplicate, unit, value and revision checks; source tolerance 0.05. */
export function check(auth: View, view: View) {
 const problems: string[] = []; const seen = new Map<string,Claim>();
 if (!view.claims.length && auth.claims.length) problems.push('extraction_failed');
 if(view.revision !== auth.revision) problems.push('stale_revision');
 for(const c of view.claims) { if(seen.has(c.key)) problems.push(`duplicate:${c.key}`); seen.set(c.key,c); if(c.declared_unit!==undefined && c.declared_unit!==c.unit) problems.push(`unit_mismatch_visible:${c.key}`); }
 for(const a of auth.claims) { const c=seen.get(a.key); if(!c) { problems.push(`missing:${a.key}`); continue; }
 if(c.unit!==a.unit) problems.push(`wrong_unit:${a.key}`);
 if(!(Math.abs(c.value-a.value)<=0.05)) problems.push(`wrong_value:${a.key}`);
 if(c.label!==a.label) problems.push(`wrong_label:${a.key}`); }
 for(const k of seen.keys()) if(!auth.claims.some(a=>a.key===k)) problems.push(`unexpected_claim:${k}`);
 return {parity:problems.length===0,problems};
}
export function freshness(expected: View, views: View[]) { return views.length===3 && views.every(v=>check(expected,v).parity); }
export interface PublishEnv extends TelemetryEnv { DB: D1Database }
export async function publish(env: PublishEnv, claims: Claim[], opts: {revision?: string} = {}) {
 const t=Date.now(); const r:Revision={revision:opts.revision ?? crypto.randomUUID(),published_at:new Date().toISOString(),claims:claims.map(c=>({...c}))};
 if(!r.revision || /[\r\n]/.test(r.revision) || new Set(claims.map(c=>c.key)).size!==claims.length || claims.some(c=>!Number.isFinite(c.value))) throw new Error('Invalid revision or claims');
 const html=renderHTML(r),md=renderMD(r),json=renderJSON(r);
 await env.DB.prepare(schema).run();
 // Render first, then atomically replace every view and its pointer in one statement.
 await env.DB.batch([env.DB.prepare(`INSERT OR REPLACE INTO seams_publication VALUES(1,?,?,?,?,?)`).bind(r.revision,json,html,md,json)]);
 record(env,{operation:'publish',family:'publication',verdict:'published',duration_ms:Date.now()-t}); return r;
}
export async function serve(env: PublishEnv, request: Request): Promise<Response> {
 const row=await env.DB.prepare('SELECT * FROM seams_publication WHERE id=1').first<Record<string,string>>();
 if(!row) return new Response('No publication',{status:404});
 const path=new URL(request.url).pathname;
 if(path==='/.well-known/parity') return Response.json({revision:row.revision,views:['/plan','/plan.md','/plan.json'],claim_level:true},{headers:{'x-revision':row.revision,'cache-control':'no-store'}});
 const accept=request.headers.get('accept') ?? '';
 const kind=path.endsWith('.json') || accept.includes('application/json') ? 'json' : path.endsWith('.md') || accept.includes('text/markdown') ? 'md' : 'html';
 return new Response(row[kind],{headers:{'content-type':{json:'application/json',md:'text/markdown',html:'text/html'}[kind], 'x-revision':row.revision,'cache-control':'no-store'}});
}
