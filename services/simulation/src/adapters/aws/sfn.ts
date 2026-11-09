// Step Functions adapter. `StartExecution` with the run ID as the execution name is
// idempotent: `ExecutionAlreadyExists` is success, and the ARN is rebuilt from the state
// machine ARN (an execution ARN differs from it only in the resource type and name).
import { SFNClient, StartExecutionCommand, StopExecutionCommand } from '@aws-sdk/client-sfn';
import type { Sfn } from '../../ports/sfn.js';

export interface AwsSfnOptions {
  readonly client: SFNClient;
  readonly stateMachineArn: string;
}

/** `arn:…:stateMachine:<name>` + `<run>` → `arn:…:execution:<name>:<run>`. */
export function executionArnOf(stateMachineArn: string, executionName: string): string {
  return `${stateMachineArn.replace(':stateMachine:', ':execution:')}:${executionName}`;
}

export class AwsSfn implements Sfn {
  constructor(private readonly options: AwsSfnOptions) {}

  async startExecution(args: { name: string; input: string }): Promise<{ executionArn: string }> {
    try {
      const out = await this.options.client.send(
        new StartExecutionCommand({
          stateMachineArn: this.options.stateMachineArn,
          name: args.name,
          input: args.input,
        }),
      );
      return {
        executionArn: out.executionArn ?? executionArnOf(this.options.stateMachineArn, args.name),
      };
    } catch (error) {
      if (error instanceof Error && error.name === 'ExecutionAlreadyExists') {
        return { executionArn: executionArnOf(this.options.stateMachineArn, args.name) };
      }
      throw error;
    }
  }

  async stopExecution(args: { executionArn: string; cause: string }): Promise<void> {
    await this.options.client.send(
      new StopExecutionCommand({ executionArn: args.executionArn, cause: args.cause }),
    );
  }
}
