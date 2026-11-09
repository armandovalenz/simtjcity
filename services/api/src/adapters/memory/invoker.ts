import type { Invoker } from '../../ports/services.js';

export interface DeletionInvocation {
  readonly projectId: string;
  readonly correlationId: string;
  readonly attemptId: string;
}

/** Records asynchronous deletion-worker invocations; it never runs the worker. */
export class FakeInvoker implements Invoker {
  readonly invocations: DeletionInvocation[] = [];

  invokeDeletionWorker(e: DeletionInvocation): Promise<void> {
    this.invocations.push({
      projectId: e.projectId,
      correlationId: e.correlationId,
      attemptId: e.attemptId,
    });
    return Promise.resolve();
  }
}
