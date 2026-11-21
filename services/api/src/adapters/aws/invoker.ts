import { tagAwsErrors } from '../../log/failure.js';
import { InvokeCommand, type LambdaClient } from '@aws-sdk/client-lambda';
import type { Invoker } from '../../ports/services.js';

export interface AwsInvokerOptions {
  readonly client: LambdaClient;
  /** `PROJECT_DELETE_WORKER_FUNCTION` */
  readonly deletionWorkerFunction: string;
}

/** Starts the project-deletion worker asynchronously (`InvocationType: 'Event'`). */
export class AwsInvoker implements Invoker {
  private readonly client: LambdaClient;
  private readonly functionName: string;

  constructor(options: AwsInvokerOptions) {
    this.client = options.client;
    tagAwsErrors(options.client);
    this.functionName = options.deletionWorkerFunction;
  }

  async invokeDeletionWorker(e: {
    projectId: string;
    correlationId: string;
    attemptId: string;
  }): Promise<void> {
    const out = await this.client.send(
      new InvokeCommand({
        FunctionName: this.functionName,
        InvocationType: 'Event',
        Payload: new TextEncoder().encode(
          JSON.stringify({
            projectId: e.projectId,
            correlationId: e.correlationId,
            attemptId: e.attemptId,
          }),
        ),
      }),
    );
    // An async invoke is accepted with 202; anything else was not queued.
    if (out.StatusCode !== 202 || out.FunctionError !== undefined) {
      throw new Error('deletion worker invocation was not accepted');
    }
  }
}
