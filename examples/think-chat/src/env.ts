import type { Env } from '../../_shared/types';
export interface WfParams { run: string; steps: number; stepMs: number }
export interface ThinkEnv extends Omit<Env, 'LANE' | 'RESOURCE'> {
  RESOURCE: DurableObjectNamespace<any>;
  LANE: Workflow<WfParams>;
  WITNESS_URL?: string;
}
