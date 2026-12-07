// copied from templates/stoppable-agent/src/index.ts at 42fdf3b
import type { Agent } from './agent';
import type { Finisher } from './finisher';
export interface RunState {
    cycle?: {
        cycle_id: string;
    };
    tasks: {
        step: string;
        status: string;
        opened_at: number;
        closed_at?: number;
    }[];
    ops: never[];
    events: never[];
}
export interface Params {
    cycle_id: string;
    outside_key: string;
    faults?: {
        f1?: boolean;
        f2?: boolean;
        f3?: boolean;
        test_sleep_ms?: number;
    };
}
export interface Env {
    RESOURCE: DurableObjectNamespace<Agent>;
    FINISHER: DurableObjectNamespace<Finisher>;
    KIND: string;
    AGENT: DurableObjectNamespace<Agent>;
    LANE: Workflow<Params>;
    DB: D1Database;
    TELEMETRY: AnalyticsEngineDataset;
    OTEL_EXPORT?: (line: string) => void;
    JOB_SERVER: string;
    JOB_SECRET?: string;
    TEST_HOOKS?: string;
    STOP_TOKEN?: string;
    ADMIN_TOKEN?: string;
}
export const mem = {
    alarm_runs: [] as number[], ctor_runs: 0, stall: null as any
};
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
