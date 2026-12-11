export interface LaneEnv {
  LANE_DO: DurableObjectNamespace<import('./lane').Lane>;
  FINISHER: DurableObjectNamespace<import('./finisher').Finisher>;
  DB: D1Database;
  BUCKET: R2Bucket;
  Q: Queue<LaneMessage>;
  JOB_SERVER: string;
  JOB_SECRET?: string;
  MODEL_URL: string;
  WITNESS_URL?: string;
  TEST_HOOKS?: string;
  STOP_TOKEN?: string;
  ADMIN_TOKEN?: string;
  KIND: string;
  TELEMETRY: AnalyticsEngineDataset;
}
// flag-only    = the arm called `platform-only` in results/local-100 (renamed; same code).
// hand-written = a careful stop written with plain platform APIs, no Seams (see src/lane.ts).
// seams        = @seams/stop with the product adapters.
export type Arm = 'seams' | 'flag-only' | 'hand-written';
export interface RunConfig {
  run: string;
  arm: Arm;
  q: { count: number; fail: number[]; workMs: number; retryDelayS: number; unfenced?: boolean; slowEffect?: boolean; sendDelayMs?: number };
  r2: { parts: number; partMs: number; finalizeDelayS: number; finalize: boolean; createHoldMs?: number; completeHoldMs?: number };
  ai: { tokens: number; tokenMs: number };
}
export type LaneMessage =
  | { kind: 'effect'; run: string; arm: Arm; op: string; fail: number; workMs: number; retryDelayS: number; unfenced?: boolean; slowEffect?: boolean }
  | { kind: 'finalize'; run: string; arm: Arm; key: string; uploadId: string; parts: number };
