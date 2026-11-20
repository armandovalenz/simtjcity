import { describe, expect, it } from 'vitest';
import { chunkFromRows } from '../testing/scene-arbitraries.js';
import { decodeSignalChunk } from './signal-decoder.js';

const ids = { runId: 'run-zonario01', networkRevisionId: 'net-zonario01' };
const rows = { tlsId: 'J1', linkCount: 3, rows: ['rrG', 'rrG', 'ryG', 'GGr'] };
const expected = { ...ids, knownTlsIds: new Set(['J1']) };

describe('decodeSignalChunk', () => {
  it('decodes a valid chunk into typed columns (8.1)', () => {
    const r = decodeSignalChunk(chunkFromRows(rows, ids), expected);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const sig = r.chunk.signals.get('J1');
    expect(sig?.initial).toBe('rrG');
    expect(Array.from(sig?.times ?? [])).toEqual([2, 3]);
    expect(sig?.states).toEqual(['ryG', 'GGr']);
  });

  it('fails with UNKNOWN_TLS for a tlsId outside the NetworkGeometry (8.4)', () => {
    const r = decodeSignalChunk(chunkFromRows(rows, ids), { ...expected, knownTlsIds: new Set() });
    expect(r).toEqual({
      ok: false,
      category: 'PLAYBACK_SIGNAL_CHUNK_INVALID',
      reason: 'UNKNOWN_TLS',
    });
  });

  it('fails with RUN_MISMATCH and NETWORK_MISMATCH (8.4)', () => {
    const chunk = chunkFromRows(rows, ids);
    expect(decodeSignalChunk(chunk, { ...expected, runId: 'run-other00001' })).toMatchObject({
      reason: 'RUN_MISMATCH',
    });
    expect(
      decodeSignalChunk(chunk, { ...expected, networkRevisionId: 'net-other00001' }),
    ).toMatchObject({ reason: 'NETWORK_MISMATCH' });
  });

  it('fails with CONTRACT for a state character outside the SUMO set and for a non-object', () => {
    const chunk = chunkFromRows(rows, ids) as { signals: { initial: string }[] };
    chunk.signals[0] = { ...(chunk.signals[0] as { initial: string }), initial: 'rrX' };
    expect(decodeSignalChunk(chunk, expected)).toMatchObject({ reason: 'CONTRACT' });
    expect(decodeSignalChunk('nope', expected)).toMatchObject({ reason: 'CONTRACT' });
  });
});
