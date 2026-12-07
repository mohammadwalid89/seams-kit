import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../templates/stoppable-agent/src/create-route.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { createCycleResponse } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

test('create returns JSON 503 when Durable Objects quota prevents registration', async () => {
    let started = false;
    const response = await createCycleResponse('x', async () => {
        throw Error('Exceeded allowed volume of requests in Durable Objects free tier.');
    }, async () => { started = true; }, async () => true);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'service_unavailable', reason: 'durable_object_free_tier_exhausted' });
    assert.equal(started, false);
});

test('create returns JSON 503 when registration or workflow service is unavailable', async () => {
    const unavailable = await createCycleResponse('x', async () => { throw Error('outside service unreachable'); }, async () => {}, async () => true);
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { error: 'service_unavailable', reason: 'create_unavailable' });
    const workflow = await createCycleResponse('x', async () => ({ outsideKey: 'x' }), async () => { throw Error('workflow unavailable'); }, async () => true);
    assert.equal(workflow.status, 503);
    assert.deepEqual(await workflow.json(), { error: 'service_unavailable', reason: 'workflow_unavailable' });
});
