// Event sequence (design "Event sequence", SL-2). A sequence is
// `Lifecycle_Rank × SEQUENCE_STAGE_STRIDE + stage-local counter`, so an event of a later
// stage always outranks every event of an earlier one, and each stage has one writer
// process that owns its counter.
import { RUN_STATUS_RANK, type RunStatus } from '@simtj/contracts';
import { createHash } from 'node:crypto';

export const SEQUENCE_STAGE_STRIDE = 1_000_000;

/** realtime-mqtt Lifecycle_Rank, shared from the contracts (gap X-01). */
export const LIFECYCLE_RANK = RUN_STATUS_RANK;

/** Who emits the events of a stage. Terminal stages are written by whichever writer wins. */
export type StageOwner =
  'run-create' | 'run-validator' | 'sumo-task' | 'run-finalizer' | 'terminal-writer';

export const STAGE_OWNER: Readonly<Record<RunStatus, StageOwner>> = Object.freeze({
  CREATED: 'run-create',
  VALIDATING: 'run-validator',
  QUEUED: 'run-validator',
  PREPARING: 'sumo-task',
  RUNNING: 'sumo-task',
  FINALIZING: 'run-finalizer',
  SUCCEEDED: 'terminal-writer',
  FAILED: 'terminal-writer',
  CANCELLED: 'terminal-writer',
});

/** `rank × stride + counter`, with `counter` an integer in `0..stride-1`. */
export function eventSequence(stage: RunStatus, counter: number): number {
  if (!Number.isInteger(counter) || counter < 0 || counter >= SEQUENCE_STAGE_STRIDE) {
    throw new RangeError('event counter is outside the stage stride');
  }
  return LIFECYCLE_RANK[stage] * SEQUENCE_STAGE_STRIDE + counter;
}

/** `ev-` plus the first 32 hex characters of SHA-256(`runId:sequence`); it fits `ID_PATTERNS.ev`. */
export function eventId(runId: string, sequence: number): string {
  return `ev-${createHash('sha256')
    .update(`${runId}:${String(sequence)}`)
    .digest('hex')
    .slice(0, 32)}`;
}
