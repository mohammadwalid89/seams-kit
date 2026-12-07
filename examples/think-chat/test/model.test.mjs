import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {build} from 'esbuild';

async function load() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'think-chat-'));
  const output = path.join(dir, 'model.mjs');
  fs.writeFileSync(path.join(dir, 'entry.ts'), `export {ScriptedModel} from '${path.resolve('examples/think-chat/src/mock-model.ts')}';\nexport {fencedModel} from '${path.resolve('examples/think-chat/src/fence.ts')}';\n`);
  await build({entryPoints: [path.join(dir, 'entry.ts')], outfile: output, bundle: true, platform: 'node', format: 'esm'});
  return import(output);
}
const prompt = (tool = false) => [{role: 'user', content: [{type: 'text', text: 'go'}]}, ...(tool ? [{role: 'tool', content: []}] : [])];
async function drain(stream, limit = Infinity) {
  const parts = []; const reader = stream.getReader();
  while (parts.length < limit) { const r = await reader.read(); if (r.done) break; parts.push(r.value); }
  return {parts, reader};
}
const noNetwork = () => { const real = globalThis.fetch; globalThis.fetch = () => { throw Error('mock model must not use the network'); }; return () => { globalThis.fetch = real; }; };

test('scripted model streams fixed tokens and reports every delivered chunk, without network', async () => {
  const {ScriptedModel} = await load(); const restore = noNetwork();
  try {
    const seen = [];
    const m = new ScriptedModel({tokens: 5, tokenMs: 1, ignoreAbort: false}, (k) => seen.push(k));
    const {parts} = await drain((await m.doStream({prompt: prompt()})).stream);
    assert.equal(parts.filter((p) => p.type === 'text-delta').length, 5);
    assert.equal(parts.at(-1).type, 'finish');
    assert.deepEqual(seen.filter((k) => k === 'model_chunk').length, 5);
    assert.equal(seen[0], 'model_call');
  } finally { restore(); }
});

test('scripted model emits one tool call, then text once a tool result is in the prompt', async () => {
  const {ScriptedModel} = await load();
  const m = new ScriptedModel({tokens: 2, tokenMs: 1, ignoreAbort: false, tool: 'outside_job', toolInput: {ms: 5}}, () => {});
  const first = (await drain((await m.doStream({prompt: prompt()})).stream)).parts;
  assert.equal(first.find((p) => p.type === 'tool-call').toolName, 'outside_job');
  assert.equal(first.at(-1).finishReason.unified, 'tool-calls');
  const second = (await drain((await m.doStream({prompt: prompt(true)})).stream)).parts;
  assert.equal(second.filter((p) => p.type === 'text-delta').length, 2);
});

test('abort ends the stream unless the model is told to ignore it', async () => {
  const {ScriptedModel} = await load();
  for (const ignoreAbort of [false, true]) {
    const c = new AbortController(); const seen = [];
    const m = new ScriptedModel({tokens: 6, tokenMs: 5, ignoreAbort}, (k) => seen.push(k));
    const {stream} = await m.doStream({prompt: prompt(), abortSignal: c.signal});
    const reader = stream.getReader(); let deltas = 0, error = null;
    while (deltas < 1) { const r = await reader.read(); if (r.value?.type === 'text-delta') deltas++; }
    c.abort();
    try { for (;;) { const r = await reader.read(); if (r.done) break; if (r.value.type === 'text-delta') deltas++; } } catch (e) { error = e; }
    if (ignoreAbort) { assert.equal(deltas, 6); assert.equal(error, null); }
    else { assert.ok(error); assert.ok(deltas < 6); }
  }
});

test('the seams fence refuses new model calls and cancels a live stream from the consumer side', async () => {
  const {ScriptedModel, fencedModel} = await load();
  const seen = []; const host = {fenced: false, readers: new Set(), ev: (k) => seen.push(k)};
  const m = fencedModel(new ScriptedModel({tokens: 50, tokenMs: 2, ignoreAbort: true}, (k) => seen.push(k)), host);
  const {stream} = await m.doStream({prompt: prompt()});
  const reader = stream.getReader(); await reader.read(); await reader.read();
  host.fenced = true;
  await assert.rejects(async () => { for (;;) { const r = await reader.read(); if (r.done) break; } });
  assert.ok(seen.includes('model_stream_cancelled'));
  const before = seen.filter((k) => k === 'model_chunk').length;
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(seen.filter((k) => k === 'model_chunk').length, before);
  await assert.rejects(() => m.doStream({prompt: prompt()}), /stopped/);
  assert.equal(host.readers.size, 0);
});
