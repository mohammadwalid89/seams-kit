export interface Event {
  operation: 'stop' | 'publish'; family?: string; arm?: string; verdict: string;
  duration_ms: number; outside_attempts?: number;
  components?: { outside?: boolean; workflow?: boolean; timers?: boolean };
}
export interface TelemetryEnv {
  TELEMETRY?: Pick<AnalyticsEngineDataset, 'writeDataPoint'>;
  OTEL_EXPORT?: (line: string) => void;
}
const boundedFamily = (family?: string) => family && /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(family) ? family : 'unknown';
/** Best effort: instrumentation never changes an operation's outcome. */
export function record(env: TelemetryEnv, e: Event): void {
  try { env.TELEMETRY?.writeDataPoint({ indexes: [e.arm ?? e.operation],
    blobs: [e.operation, e.verdict, boundedFamily(e.family),
      String(e.components?.outside ?? ''), String(e.components?.workflow ?? ''), String(e.components?.timers ?? '')],
    doubles: [e.duration_ms, e.outside_attempts ?? 0] }); } catch {}
  try { env.OTEL_EXPORT?.(toJSONL(e)); } catch {}
}
export function toOTel(e: Event, time = Date.now()) {
  return { name: `seams.${e.operation}`, timeUnixNano: String(BigInt(time) * 1000000n),
    attributes: Object.entries({...e, family: boundedFamily(e.family)}).filter(([k]) => k !== 'components' && k !== 'runId').map(([key,value]) => ({ key, value:
      typeof value === 'number' ? { doubleValue: value } : { stringValue: String(value) } })) };
}
/** One OpenTelemetry span per operation, ready for append-only JSONL storage. */
export function toJSONL(e: Event, time = Date.now()): string { return JSON.stringify(toOTel(e,time)) + '\n'; }
