// Example tests for `SignalStateChunk` and the `ResultManifest` signal fields (3d-sumo-scene
// Requirement 5, DC-44): one happy path, one invalid input asserting the documented code and path,
// and the boundary cases of the change-time window.
import { describe, expect, it } from 'vitest';
import { parseContract } from '../validate.js';
import { runResultsViewFixtureForTest } from './signal-state-chunk.test-support.js';

const chunk = {
  schemaVersion: '1.0.0',
  runId: 'run-0123456789ab',
  networkRevisionId: 'net-0123456789ab',
  chunkIndex: 1,
  startSeconds: 0,
  endSeconds: 600,
  signals: [
    {
      tlsId: 'J12',
      linkCount: 8,
      initial: 'GGggrrrr',
      changes: [
        { t: 32, state: 'yyyyrrrr' },
        { t: 35, state: 'rrrrGGgg' },
      ],
    },
  ],
};

function fieldErrors(doc: unknown): [string, string][] {
  const result = parseContract('SignalStateChunk', doc);
  if (result.ok) return [];
  return result.issues.fieldErrors.map((fe) => [fe.path, fe.code]);
}

describe('Feature: 3d-sumo-scene, SignalStateChunk (Requirement 5.1 to 5.3)', () => {
  it('accepts the design example', () => {
    expect(parseContract('SignalStateChunk', chunk).ok).toBe(true);
  });
  it('accepts a change exactly at endSeconds and a chunk with no signals', () => {
    const atEnd = {
      ...chunk,
      signals: [{ ...chunk.signals[0], changes: [{ t: 600, state: 'rrrrGGgg' }] }],
    };
    expect(parseContract('SignalStateChunk', atEnd).ok).toBe(true);
    expect(parseContract('SignalStateChunk', { ...chunk, signals: [] }).ok).toBe(true);
  });
  it('rejects a change at startSeconds with OUT_OF_RANGE at the change time', () => {
    const doc = {
      ...chunk,
      signals: [{ ...chunk.signals[0], changes: [{ t: 0, state: 'rrrrGGgg' }] }],
    };
    expect(fieldErrors(doc)).toEqual([['/signals/0/changes/0/t', 'OUT_OF_RANGE']]);
  });
  it('rejects a duplicate tlsId with DUPLICATE at the later occurrence (5.3)', () => {
    const doc = { ...chunk, signals: [chunk.signals[0], { ...chunk.signals[0] }] };
    expect(fieldErrors(doc)).toEqual([['/signals/1/tlsId', 'DUPLICATE']]);
  });
  it('rejects a state character outside CONNECTION_STATES with INVALID_FORMAT (5.3)', () => {
    const doc = { ...chunk, signals: [{ ...chunk.signals[0], initial: 'GGggrrrX' }] };
    expect(fieldErrors(doc)).toEqual([['/signals/0/initial', 'INVALID_FORMAT']]);
  });
  it('rejects a state of the wrong length and a repeated state (5.2)', () => {
    const wrong = { ...chunk, signals: [{ ...chunk.signals[0], initial: 'GGgg' }] };
    expect(fieldErrors(wrong)).toEqual([['/signals/0/initial', 'INVARIANT_VIOLATED']]);
    const repeated = {
      ...chunk,
      signals: [{ ...chunk.signals[0], changes: [{ t: 32, state: 'GGggrrrr' }] }],
    };
    expect(fieldErrors(repeated)).toEqual([['/signals/0/changes/0/state', 'INVARIANT_VIOLATED']]);
  });
  it('rejects an end that is not after the start and undeclared properties (5.1)', () => {
    expect(fieldErrors({ ...chunk, endSeconds: 0, signals: [] })).toEqual([
      ['/endSeconds', 'INVARIANT_VIOLATED'],
    ]);
    expect(fieldErrors({ ...chunk, x: 1 })).toEqual([['/x', 'UNDECLARED_PROPERTY']]);
  });
});

describe('Feature: 3d-sumo-scene, ResultManifest signal fields (Requirement 5.4, 5.5, 5.10)', () => {
  const { manifest } = runResultsViewFixtureForTest();
  it('accepts a manifest with signal keys, with an empty list, and without the fields', () => {
    expect(parseContract('ResultManifest', manifest).ok).toBe(true);
    const emptyList: Record<string, unknown> = { ...manifest, signalStateKeys: [] };
    delete emptyList['signalStateChunks'];
    expect(parseContract('ResultManifest', emptyList).ok).toBe(true);
    const legacy: Record<string, unknown> = { ...manifest };
    delete legacy['signalStateKeys'];
    delete legacy['signalStateChunks'];
    delete legacy['inputSummary'];
    expect(parseContract('ResultManifest', legacy).ok).toBe(true);
  });
  it('rejects a signal key without a checksum on a SUCCEEDED manifest at /artifactChecksums', () => {
    const doc = { ...manifest, artifactChecksums: manifest.artifactChecksums.slice(0, -1) };
    const result = parseContract('ResultManifest', doc);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.fieldErrors.map((fe) => [fe.path, fe.code])).toEqual([
      ['/artifactChecksums', 'INVARIANT_VIOLATED'],
    ]);
  });
  it('accepts touching chunk windows and rejects a chunk past durationSeconds', () => {
    expect(manifest.signalStateChunks[0]?.endSeconds).toBe(
      manifest.signalStateChunks[1]?.startSeconds,
    );
    const late = {
      ...manifest,
      signalStateChunks: [
        manifest.signalStateChunks[0],
        { chunkIndex: 2, startSeconds: 300, endSeconds: 601 },
      ],
    };
    const result = parseContract('ResultManifest', late);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.fieldErrors.map((fe) => [fe.path, fe.code])).toEqual([
      ['/signalStateChunks/1/endSeconds', 'OUT_OF_RANGE'],
    ]);
  });
});
