import { assertReachable, endpointFromEnv } from './tables.js';
/**
 * Fails the whole run, never skips, when DynamoDB Local is not configured or reachable.
 * The message is printed here as well because Vitest 5 crashes while printing an error
 * thrown from a global setup file.
 */
export async function setup(): Promise<void> {
  try {
    await assertReachable(endpointFromEnv(process.env));
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'DynamoDB Local endpoint missing');
    throw error;
  }
}
