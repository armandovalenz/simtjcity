// Reads one Run item with a consistent read. A missing or malformed item is a defect of the
// caller's input or of the store, so it throws; the state machine routes it to the
// Failure_Handler.
import type { Run } from '@simtj/contracts';
import { SimulationError } from '../errors/safe-error.js';
import type { Db } from '../ports/db.js';
import { runFromItem, runKey } from '../store/items.js';

export async function loadRun(db: Db, runId: string): Promise<Run> {
  const item = await db.getItem(runKey(runId), { consistent: true });
  if (item === undefined) throw new SimulationError('NOT_FOUND', 'NOT_FOUND');
  return runFromItem(item);
}
