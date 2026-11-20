import type { TelemetrySample } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import {
  effectiveRunStatus,
  emptyLiveFeed,
  liveDots,
  reduceLiveFeed,
  type LiveFeedContext,
} from './live-feed.js';

const sample: TelemetrySample = {
  simTimeSeconds: 5,
  part: 1,
  partCount: 1,
  vehicles: [{ vehicleId: 'v1', position: [-117, 32.5], speedMps: 3, headingDeg: 10 }],
};
const ctx: LiveFeedContext = { activeRunId: 'run-a', viewLive: true, fetchedStatus: 'RUNNING' };

describe('reduceLiveFeed', () => {
  it('returns the identical state for a sample of another run (15.6)', () => {
    const s = emptyLiveFeed('run-a');
    expect(
      reduceLiveFeed(s, { kind: 'telemetrySample', runId: 'run-b', atMs: 1, sample }, ctx),
    ).toBe(s);
  });
  it('returns the identical state without viewLive or without an active run (13.4)', () => {
    const s = emptyLiveFeed('run-a');
    const e = { kind: 'telemetrySample', runId: 'run-a', atMs: 1, sample } as const;
    expect(reduceLiveFeed(s, e, { ...ctx, viewLive: false })).toBe(s);
    expect(reduceLiveFeed(s, e, { ...ctx, activeRunId: null })).toBe(s);
  });
  it('keeps the terminal status when a non-terminal one follows (15.8)', () => {
    let s = emptyLiveFeed('run-a');
    s = reduceLiveFeed(
      s,
      { kind: 'runState', state: { runId: 'run-a', status: 'FAILED' }, atMs: 1 },
      ctx,
    );
    s = reduceLiveFeed(
      s,
      { kind: 'runState', state: { runId: 'run-a', status: 'RUNNING' }, atMs: 2 },
      ctx,
    );
    expect(effectiveRunStatus('RUNNING', s.liveStatus)).toBe(
      s.liveStatus === 'RUNNING' ? 'RUNNING' : 'FAILED',
    );
    expect(effectiveRunStatus('FAILED', 'RUNNING')).toBe('FAILED');
    expect(effectiveRunStatus('RUNNING', 'SUCCEEDED')).toBe('SUCCEEDED');
    expect(effectiveRunStatus('RUNNING', null)).toBe('RUNNING');
  });
  it('shows dots for a fresh sample and none after 10,000 ms or after replayReady (15.10)', () => {
    let s = reduceLiveFeed(
      emptyLiveFeed('run-a'),
      { kind: 'telemetrySample', runId: 'run-a', atMs: 1000, sample },
      ctx,
    );
    expect(liveDots(s, ctx, 10_999)).toEqual([{ vehicleId: 'v1', position: [-117, 32.5] }]);
    expect(liveDots(s, ctx, 11_000)).toEqual([]);
    s = reduceLiveFeed(s, { kind: 'replayReady', runId: 'run-a', atMs: 2000 }, ctx);
    expect(liveDots(s, ctx, 2_001)).toEqual([]);
    // Samples after replayReady are dropped.
    expect(
      reduceLiveFeed(s, { kind: 'telemetrySample', runId: 'run-a', atMs: 3000, sample }, ctx),
    ).toBe(s);
  });
  it('a null snapshot clears liveStatus only (15.5)', () => {
    let s = reduceLiveFeed(
      emptyLiveFeed('run-a'),
      { kind: 'telemetrySample', runId: 'run-a', atMs: 1000, sample },
      ctx,
    );
    s = reduceLiveFeed(
      s,
      { kind: 'runState', state: { runId: 'run-a', status: 'RUNNING' }, atMs: 1001 },
      ctx,
    );
    s = reduceLiveFeed(s, { kind: 'runState', state: null, atMs: 1002 }, ctx);
    expect(s.liveStatus).toBeNull();
    expect(s.lastSample).toBe(sample);
  });
  it('shows no dots once the effective status is terminal', () => {
    const s = reduceLiveFeed(
      emptyLiveFeed('run-a'),
      { kind: 'telemetrySample', runId: 'run-a', atMs: 1000, sample },
      ctx,
    );
    expect(liveDots(s, { ...ctx, fetchedStatus: 'FAILED' }, 1001)).toEqual([]);
  });
});

describe('terminal live status is absorbing (regression for Property 20)', () => {
  const ctx = { activeRunId: 'run-a1', viewLive: true, fetchedStatus: 'RUNNING' as const };
  it('a null snapshot or a later RUNNING snapshot does not revive a FAILED run', () => {
    let s = emptyLiveFeed('run-a1');
    s = reduceLiveFeed(
      s,
      { kind: 'runState', state: { runId: 'run-a1', status: 'FAILED' }, atMs: 1 },
      ctx,
    );
    expect(s.liveStatus).toBe('FAILED');
    expect(reduceLiveFeed(s, { kind: 'runState', state: null, atMs: 2 }, ctx)).toBe(s);
    expect(
      reduceLiveFeed(
        s,
        { kind: 'runState', state: { runId: 'run-a1', status: 'RUNNING' }, atMs: 3 },
        ctx,
      ),
    ).toBe(s);
  });
});

describe('multi-part samples (DC-45, ADR-013)', () => {
  const part = (n: number, count: number, t: number, ids: string[]): TelemetrySample => ({
    simTimeSeconds: t,
    part: n,
    partCount: count,
    vehicles: ids.map((id) => ({
      vehicleId: id,
      position: [-117, 32.5] as [number, number],
      speedMps: 1,
      headingDeg: 0,
      vehicleType: 'bus',
    })),
  });
  const feed = (samples: TelemetrySample[]) =>
    samples.reduce(
      (s, sm, i) =>
        reduceLiveFeed(
          s,
          { kind: 'telemetrySample', runId: 'run-a', atMs: 1000 + i, sample: sm },
          ctx,
        ),
      emptyLiveFeed('run-a'),
    );
  it('draws the vehicles of all parts once the last part arrives, with vehicleType', () => {
    const s = feed([part(1, 3, 7, ['a', 'b']), part(2, 3, 7, ['c']), part(3, 3, 7, ['d'])]);
    expect(liveDots(s, ctx, 1100).map((d) => d.vehicleId)).toEqual(['a', 'b', 'c', 'd']);
    expect(liveDots(s, ctx, 1100)[0]?.vehicleType).toBe('bus');
  });
  it('keeps the previous complete sample while a new one is partial', () => {
    const s = feed([part(1, 1, 6, ['old']), part(1, 2, 7, ['a'])]);
    expect(liveDots(s, ctx, 1100).map((d) => d.vehicleId)).toEqual(['old']);
  });
  it('does not attach a part that skips a number or changes simTimeSeconds', () => {
    expect(liveDots(feed([part(1, 3, 7, ['a']), part(3, 3, 7, ['c'])]), ctx, 1100)).toEqual([]);
    expect(liveDots(feed([part(1, 2, 7, ['a']), part(2, 2, 8, ['b'])]), ctx, 1100)).toEqual([]);
  });
});
