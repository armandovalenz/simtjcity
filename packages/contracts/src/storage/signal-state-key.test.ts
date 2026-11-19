// Key_Builder `signalStateChunkKey` (3d-sumo-scene Requirement 5, DC-44): format, rejection, the
// `parseKey` inverse and the reservation of its name in `runOutputKey`.
import { describe, expect, it } from 'vitest';
import { KeyBuilderError, parseKey, runOutputKey, signalStateChunkKey } from './keys.js';

const ARGS = { projectId: 'prj-zonario', runId: 'run-zonario01' } as const;

describe('Feature: 3d-sumo-scene, signalStateChunkKey (DC-44)', () => {
  it('formats chunk indices 1 and 9999 as 4 padded digits under the run outputs prefix', () => {
    expect(signalStateChunkKey({ ...ARGS, chunkIndex: 1 })).toBe(
      'projects/prj-zonario/runs/run-zonario01/outputs/signal-states-0001.json.gz',
    );
    expect(signalStateChunkKey({ ...ARGS, chunkIndex: 9999 })).toBe(
      'projects/prj-zonario/runs/run-zonario01/outputs/signal-states-9999.json.gz',
    );
  });
  it('rejects chunk indices 0 and 10000 naming chunkIndex', () => {
    for (const bad of [0, 10000]) {
      try {
        signalStateChunkKey({ ...ARGS, chunkIndex: bad });
        expect.unreachable('expected KeyBuilderError');
      } catch (error) {
        expect(error).toBeInstanceOf(KeyBuilderError);
        expect((error as KeyBuilderError).argument).toBe('chunkIndex');
      }
    }
  });
  it('is inverted by parseKey and its name is not a runOutputKey name', () => {
    const key = signalStateChunkKey({ ...ARGS, chunkIndex: 12 });
    expect(parseKey(key)).toEqual({
      kind: 'runSignalState',
      args: { ...ARGS, chunkIndex: '0012' },
    });
    expect(() => runOutputKey({ ...ARGS, name: 'signal-states-0012.json.gz' })).toThrow(
      KeyBuilderError,
    );
    expect(runOutputKey({ ...ARGS, name: 'signal-states.json' })).toBe(
      'projects/prj-zonario/runs/run-zonario01/outputs/signal-states.json',
    );
  });
});
