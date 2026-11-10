import type { Ecs } from '../../ports/ecs.js';
import { CallLog } from './call-log.js';

export class MemoryEcs implements Ecs {
  readonly stopped: { taskArn: string; reason: string }[] = [];
  constructor(readonly log: CallLog = new CallLog()) {}
  stopTask(args: { taskArn: string; reason: string }): Promise<void> {
    this.stopped.push({ ...args });
    this.log.record({ kind: 'ecs.stop', taskArn: args.taskArn });
    return Promise.resolve();
  }
}
