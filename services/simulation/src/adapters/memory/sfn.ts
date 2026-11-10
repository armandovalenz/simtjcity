import type { Sfn } from '../../ports/sfn.js';
import { CallLog } from './call-log.js';

export const MEMORY_STATE_MACHINE_ARN =
  'arn:aws:states:us-west-2:000000000000:stateMachine:memory-run';

/** In-memory Step Functions stub (labelled fake). A repeated name is success, like AWS. */
export class MemorySfn implements Sfn {
  readonly executions = new Map<string, { executionArn: string; input: string }>();
  readonly stopped: string[] = [];
  failStartWith: Error | undefined;

  constructor(readonly log: CallLog = new CallLog()) {}

  startExecution(args: { name: string; input: string }): Promise<{ executionArn: string }> {
    if (this.failStartWith !== undefined) return Promise.reject(this.failStartWith);
    const existing = this.executions.get(args.name);
    const executionArn =
      existing?.executionArn ??
      `${MEMORY_STATE_MACHINE_ARN.replace(':stateMachine:', ':execution:')}:${args.name}`;
    if (existing === undefined) this.executions.set(args.name, { executionArn, input: args.input });
    this.log.record({ kind: 'sfn.start', name: args.name, created: existing === undefined });
    return Promise.resolve({ executionArn });
  }

  stopExecution(args: { executionArn: string; cause: string }): Promise<void> {
    this.stopped.push(args.executionArn);
    this.log.record({ kind: 'sfn.stop', executionArn: args.executionArn });
    return Promise.resolve();
  }
}
