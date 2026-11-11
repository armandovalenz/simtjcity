import type { ContractOf } from '@simtj/contracts';
import type { ClientError } from '../../../shared/api/types';

export type RunResultsView = ContractOf<'RunResultsView'>;
export type Run = ContractOf<'Run'>;

export type PlaybackFailureCategory =
  'PLAYBACK_CHECKSUM_MISMATCH' | 'PLAYBACK_CHUNK_INVALID' | 'PLAYBACK_CHUNK_FETCH_FAILED';

/** An API error is shown through the Error_Presenter; a replay failure through `playback.*` copy. */
export type PlaybackFailure =
  | { kind: 'api'; error: ClientError }
  | {
      kind: 'replay';
      category: PlaybackFailureCategory;
      correlationId: string;
      httpStatus?: number;
    };
