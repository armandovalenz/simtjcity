import { describe, expect, it } from 'vitest';
import {
  ANNOUNCE_WINDOW_MS,
  announcerStep,
  initialAnnouncerState,
  type AnnouncerInput,
} from './announcer';

const state = (
  status: AnnouncerInput & { kind: 'state' } extends infer S
    ? S extends { status: infer T }
      ? T
      : never
    : never,
  progressPercent: number | null = null,
  connection: Extract<AnnouncerInput, { kind: 'state' }>['connection'] = { kind: 'connected' },
): AnnouncerInput => ({
  kind: 'state',
  status,
  progressPercent,
  connection,
});

describe('announcerStep', () => {
  it('three changes in 2 s give one immediate message and one at 5 s', () => {
    let s = initialAnnouncerState();
    const spoken: Array<[number, string]> = [];
    const run = (input: AnnouncerInput, now: number) => {
      const r = announcerStep(s, input, now);
      s = r.state;
      r.speak.forEach((a) => spoken.push([now, a.kind === 'status' ? a.status : a.kind]));
      return r;
    };
    run(state('VALIDATING'), 0);
    run(state('QUEUED'), 1_000);
    const last = run(state('PREPARING'), 2_000);
    expect(spoken).toEqual([[0, 'VALIDATING']]);
    expect(last.wakeAtMs).toBe(ANNOUNCE_WINDOW_MS);
    run({ kind: 'tick' }, ANNOUNCE_WINDOW_MS);
    expect(spoken).toEqual([
      [0, 'VALIDATING'],
      [5_000, 'PREPARING'],
    ]);
  });

  it('a terminal status during an open window is spoken at once and drops the pending message', () => {
    let s = initialAnnouncerState();
    s = announcerStep(s, state('QUEUED'), 0).state;
    s = announcerStep(s, state('RUNNING'), 1_000).state;
    expect(s.pending).toMatchObject({ kind: 'status', status: 'RUNNING' });
    const r = announcerStep(s, state('SUCCEEDED'), 2_000);
    expect(r.speak).toEqual([{ kind: 'status', status: 'SUCCEEDED', terminal: true }]);
    expect(r.state.pending).toBeNull();
    expect(r.wakeAtMs).toBeNull();
  });

  it('speaks each of 25, 50 and 75 once, and only the highest on a jump', () => {
    let s = initialAnnouncerState();
    s = announcerStep(s, state('RUNNING', 0), 0).state;
    const jump = announcerStep(s, state('RUNNING', 80), 10_000);
    expect(jump.speak).toEqual([{ kind: 'progress', milestone: 75 }]);
    const again = announcerStep(jump.state, state('RUNNING', 90), 20_000);
    expect(again.speak).toEqual([]);
  });

  it('announces reconnecting once per cycle and offline when reached', () => {
    let s = initialAnnouncerState();
    s = announcerStep(s, state('RUNNING', 10), 0).state;
    const a = announcerStep(s, state('RUNNING', 10, { kind: 'reconnecting', attempt: 1 }), 10_000);
    expect(a.speak).toEqual([{ kind: 'connection', state: 'reconnecting' }]);
    const b = announcerStep(
      a.state,
      state('RUNNING', 10, { kind: 'reconnecting', attempt: 2 }),
      20_000,
    );
    expect(b.speak).toEqual([]);
    const c = announcerStep(b.state, state('RUNNING', 10, { kind: 'offline' }), 30_000);
    expect(c.speak).toEqual([{ kind: 'connection', state: 'offline' }]);
  });
});
