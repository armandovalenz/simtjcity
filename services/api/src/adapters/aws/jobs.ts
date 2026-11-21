import { tagAwsErrors } from '../../log/failure.js';
import { SFNClient, StartExecutionCommand } from '@aws-sdk/client-sfn';
import { JobStartFailed, type Jobs } from '../../ports/services.js';
import type { JobInput } from '../../ports/types.js';

export interface AwsJobsOptions {
  readonly client: SFNClient;
  readonly stateMachineArns: Readonly<Record<'networkPrep' | 'demandBuild', string>>;
}

/**
 * Step Functions adapter. The execution `name` makes a retried start idempotent
 * while that execution is running with the same input. Any failure, including
 * `ExecutionAlreadyExists`, becomes `JobStartFailed` carrying only the error name.
 */
export class AwsJobs implements Jobs {
  private readonly client: SFNClient;
  private readonly arns: Readonly<Record<'networkPrep' | 'demandBuild', string>>;

  constructor(options: AwsJobsOptions) {
    this.client = options.client;
    tagAwsErrors(options.client);
    this.arns = options.stateMachineArns;
  }

  async start(
    machine: 'networkPrep' | 'demandBuild',
    name: string,
    input: JobInput,
  ): Promise<void> {
    try {
      await this.client.send(
        new StartExecutionCommand({
          stateMachineArn: this.arns[machine],
          name,
          input: JSON.stringify(input),
        }),
      );
    } catch (error) {
      throw new JobStartFailed(error instanceof Error ? error.name : 'StartExecutionFailed', {
        cause: error,
      });
    }
  }
}
