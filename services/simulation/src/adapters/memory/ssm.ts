import type { Ssm } from '../../ports/ssm.js';

/** In-memory parameter store; `failWith` simulates an SSM outage. */
export class MemorySsm implements Ssm {
  readonly parameters = new Map<string, string>();
  readonly reads: string[] = [];
  failWith: Error | undefined;

  getParameter(name: string): Promise<string | undefined> {
    this.reads.push(name);
    if (this.failWith !== undefined) return Promise.reject(this.failWith);
    return Promise.resolve(this.parameters.get(name));
  }
}
