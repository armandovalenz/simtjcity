import { isDeepStrictEqual } from 'node:util';
import { JobStartFailed, type Jobs } from '../../ports/services.js';
import type { JobInput } from '../../ports/types.js';

export interface StartedJob {
  readonly machine: 'networkPrep' | 'demandBuild';
  readonly name: string;
  readonly input: JobInput;
}

/**
 * Step Functions fake. Like `StartExecution`, a repeated `name` with the same
 * input is idempotent (recorded once) and with a different input fails.
 * It records executions; it never runs a job.
 */
export class FakeJobs implements Jobs {
  readonly started: StartedJob[] = [];

  start(machine: 'networkPrep' | 'demandBuild', name: string, input: JobInput): Promise<void> {
    const same = this.started.find((j) => j.machine === machine && j.name === name);
    if (same !== undefined) {
      return isDeepStrictEqual(same.input, input)
        ? Promise.resolve()
        : Promise.reject(new JobStartFailed('ExecutionAlreadyExists'));
    }
    this.started.push({ machine, name, input: { ...input } });
    return Promise.resolve();
  }
}
