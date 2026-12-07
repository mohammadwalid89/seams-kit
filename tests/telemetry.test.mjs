import {test} from 'node:test';
import assert from 'node:assert/strict';
import {record,toJSONL} from '../packages/telemetry/dist/index.js';

test('one point and one export line per operation',()=>{
 const points=[],lines=[];const env={TELEMETRY:{writeDataPoint:p=>points.push(p)},OTEL_EXPORT:l=>lines.push(l)};
 for(const operation of ['stop','publish'])record(env,{operation,family:'cycle',verdict:'stopped',duration_ms:7});
 assert.equal(points.length,2);assert.equal(lines.length,2);
 assert.deepEqual(lines.map(l=>JSON.parse(l).name),['seams.stop','seams.publish']);
 assert.ok(lines.every(l=>l.endsWith('\n')));
});
test('exporter failure does not change the operation',()=>{
 assert.doesNotThrow(()=>record({TELEMETRY:{writeDataPoint(){throw Error('down')}},OTEL_EXPORT(){throw Error('down')}},{operation:'stop',verdict:'stopping',duration_ms:1}));
 assert.equal(JSON.parse(toJSONL({operation:'publish',verdict:'published',duration_ms:0},0)).timeUnixNano,'0');
});
