import { assertReachable, endpointsFromEnv } from './tables.js';

/** Fails the whole run, with a clear message, when an emulator cannot be reached. */
export async function setup(): Promise<void> {
  await assertReachable(endpointsFromEnv(process.env));
}
