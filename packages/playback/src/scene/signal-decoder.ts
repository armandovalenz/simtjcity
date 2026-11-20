// Signal decoder (Requirements 8.4, 8.11). Validates a SignalStateChunk against the contract and
// the run, then turns every change list into typed columns for the Signal_Timeline.
import { parseContract } from '@simtj/contracts';

export interface DecodedSignal {
  readonly linkCount: number;
  readonly initial: string;
  readonly times: Float64Array;
  readonly states: readonly string[];
}

export interface DecodedSignalChunk {
  readonly runId: string;
  readonly networkRevisionId: string;
  readonly chunkIndex: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly signals: ReadonlyMap<string, DecodedSignal>;
}

export type SignalDecodeFailureReason =
  'CONTRACT' | 'RUN_MISMATCH' | 'NETWORK_MISMATCH' | 'UNKNOWN_TLS';

export type SignalDecodeResult =
  | { ok: true; chunk: DecodedSignalChunk }
  | {
      ok: false;
      category: 'PLAYBACK_SIGNAL_CHUNK_INVALID';
      reason: SignalDecodeFailureReason;
    };

export interface ExpectedSignalChunk {
  readonly runId: string;
  readonly networkRevisionId: string;
  readonly knownTlsIds: ReadonlySet<string>;
}

const fail = (reason: SignalDecodeFailureReason): SignalDecodeResult => ({
  ok: false,
  category: 'PLAYBACK_SIGNAL_CHUNK_INVALID',
  reason,
});

export function decodeSignalChunk(
  input: unknown,
  expected: ExpectedSignalChunk,
): SignalDecodeResult {
  const parsed = parseContract('SignalStateChunk', input);
  if (!parsed.ok) return fail('CONTRACT');
  const c = parsed.value;
  if (c.runId !== expected.runId) return fail('RUN_MISMATCH');
  if (c.networkRevisionId !== expected.networkRevisionId) return fail('NETWORK_MISMATCH');
  const signals = new Map<string, DecodedSignal>();
  for (const s of c.signals) {
    if (!expected.knownTlsIds.has(s.tlsId)) return fail('UNKNOWN_TLS');
    signals.set(s.tlsId, {
      linkCount: s.linkCount,
      initial: s.initial,
      times: Float64Array.from(s.changes, (ch) => ch.t),
      states: s.changes.map((ch) => ch.state),
    });
  }
  return {
    ok: true,
    chunk: {
      runId: c.runId,
      networkRevisionId: c.networkRevisionId,
      chunkIndex: c.chunkIndex,
      startSeconds: c.startSeconds,
      endSeconds: c.endSeconds,
      signals,
    },
  };
}
