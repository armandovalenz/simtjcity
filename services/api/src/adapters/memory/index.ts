import { MemoryBlob } from './blob.js';
import { TestClock } from './clock.js';
import { FakeCognito } from './cognito.js';
import { MemoryDb } from './db.js';
import { UlidIds, seededPrng } from './ids.js';
import { FakeInvoker } from './invoker.js';
import { FakeJobs } from './jobs.js';
import { FakeParams } from './params.js';

export * from './blob.js';
export * from './clock.js';
export * from './cognito.js';
export * from './db.js';
export * from './faults.js';
export * from './helper-agent.js';
export * from './helper-delegation.js';
export * from './ids.js';
export * from './invoker.js';
export * from './jobs.js';
export * from './params.js';

/** One consistent set of in-memory ports sharing a single `TestClock`. */
export function createMemoryPorts(options: { seed?: number } = {}) {
  const clock = new TestClock();
  return {
    clock,
    db: new MemoryDb({ clock }),
    blob: new MemoryBlob({ clock }),
    jobs: new FakeJobs(),
    invoker: new FakeInvoker(),
    params: new FakeParams(),
    cognito: new FakeCognito(),
    ids: new UlidIds(clock, seededPrng(options.seed ?? 1)),
  };
}
