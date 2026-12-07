// The small Workflow start_workflow starts: a few slow steps, each reported to the witness.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { witness } from './witness';
import type { ThinkEnv, WfParams } from './env';
export class SlowSteps extends WorkflowEntrypoint<ThinkEnv, WfParams> {
  async run(event: WorkflowEvent<WfParams>, step: WorkflowStep) {
    const { run, steps, stepMs } = event.payload;
    for (let i = 0; i < steps; i++) {
      await step.do(`step-${i}`, async () => {
        await witness(this.env.WITNESS_URL, run, 'wf_step', { i });
        await new Promise(r => setTimeout(r, stepMs));
        return i;
      });
    }
    await witness(this.env.WITNESS_URL, run, 'wf_done');
  }
}
