// ECS adapter: stops the Fargate task of a run.
import { StopTaskCommand, type ECSClient } from '@aws-sdk/client-ecs';
import type { Ecs } from '../../ports/ecs.js';

export interface AwsEcsOptions {
  readonly client: ECSClient;
  readonly cluster: string;
}

export class AwsEcs implements Ecs {
  constructor(private readonly options: AwsEcsOptions) {}

  async stopTask(args: { taskArn: string; reason: string }): Promise<void> {
    await this.options.client.send(
      new StopTaskCommand({
        cluster: this.options.cluster,
        task: args.taskArn,
        reason: args.reason,
      }),
    );
  }
}
