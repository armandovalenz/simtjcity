import { describe, expect, it } from 'vitest';
import { appearanceOf } from './signal-color.js';
import type { DecodedSignal, DecodedSignalChunk } from './signal-decoder.js';
import type { SignalHead } from './signal-heads.js';
import {
  diffHeads,
  headAppearances,
  stateAt,
  statesAt,
  countAppearances,
} from './signal-timeline.js';

const sig: DecodedSignal = {
  linkCount: 2,
  initial: 'rG',
  times: Float64Array.from([10, 20]),
  states: ['Gr', 'yr'],
};
const chunk: DecodedSignalChunk = {
  runId: 'run-zonario01',
  networkRevisionId: 'net-zonario01',
  chunkIndex: 1,
  startSeconds: 0,
  endSeconds: 600,
  signals: new Map([['J', sig]]),
};
const head = (idx: number): SignalHead => ({
  headId: `J:${String(idx)}`,
  tlsId: 'J',
  tlsLinkIndex: idx,
  fromLaneId: 'E_0',
  position: [0, 0],
  bearingDeg: 0,
});

describe('Signal_Timeline', () => {
  it('returns initial before the first change (8.1)', () => {
    expect(stateAt(sig, 0)).toBe('rG');
    expect(stateAt(sig, 9.99)).toBe('rG');
  });

  it('returns the new state at a change time and the last change afterwards (8.1)', () => {
    expect(stateAt(sig, 10)).toBe('Gr');
    expect(stateAt(sig, 19)).toBe('Gr');
    expect(stateAt(sig, 20)).toBe('yr');
    expect(stateAt(sig, 599)).toBe('yr');
  });

  it('gives unknown for a head whose signal has no state and for an index out of range (8.6, 9.10)', () => {
    const states = statesAt(chunk, 10);
    const { appearances, outOfRange } = headAppearances(
      [head(0), head(1), head(5), { ...head(0), headId: 'K:0', tlsId: 'K' }],
      states,
    );
    expect(appearances.get('J:0')).toBe(appearanceOf('G'));
    expect(appearances.get('J:1')).toBe('red');
    expect(appearances.get('J:5')).toBe('unknown');
    expect(appearances.get('K:0')).toBe('unknown');
    expect(outOfRange).toEqual(['J']);
  });

  it('returns only changed heads in a diff (8.8)', () => {
    const a = headAppearances([head(0), head(1)], statesAt(chunk, 0)).appearances;
    const b = headAppearances([head(0), head(1)], statesAt(chunk, 10)).appearances;
    expect(diffHeads(a, b)).toEqual([
      { headId: 'J:0', appearance: 'green' },
      { headId: 'J:1', appearance: 'red' },
    ]);
    expect(diffHeads(b, b)).toEqual([]);
    expect(diffHeads(new Map(), b)).toHaveLength(2);
  });

  it('counts heads per appearance for the summary line (9.5)', () => {
    const b = headAppearances([head(0), head(1)], statesAt(chunk, 10)).appearances;
    expect(countAppearances(b)).toEqual({ red: 1, yellow: 0, green: 1, off: 0, unknown: 0 });
  });
});
