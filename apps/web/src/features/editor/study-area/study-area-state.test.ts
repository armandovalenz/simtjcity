import { describe, expect, it } from 'vitest';
import {
  CORRELATION,
  drive,
  fail,
  ok,
  studyArea,
  testEnv,
  availabilityFor,
  PROJECT_ID,
} from '../testing/fixtures';
import { initialEditorState } from '../session/editor-state';
import { parseEditorRoute } from '../session/route-params';
import type { EditorEvent } from '../session/events';
import { boxDraftToPolygon } from './box-draft';
import { MAX_FAILED_POLL_READS } from '../session/poll';
import { INITIAL_SELECTOR, prepareBlock, prepareBusy, selectorValidity } from './study-area-state';
import { testBounds, zonaRioBoundary } from './testing';
const route = parseEditorRoute('view=studyArea');
const fresh = () => initialEditorState(PROJECT_ID, route);
const boundary = {
  fixtureBoundary: zonaRioBoundary(),
  maxStudyAreaKm2: 4,
  areaMethod: 'WGS84_ELLIPSOID_GEODESIC' as const,
};
const f = testBounds(4).fixture;
const mid = (fx: number, fy: number): [number, number] => [
  f.west + (f.east - f.west) * fx,
  f.south + (f.north - f.south) * fy,
];
const boxEvents = (events: readonly Extract<EditorEvent, { type: 'studyAreaBox' }>['event'][]) =>
  events.map((event): EditorEvent => ({ type: 'studyAreaBox', event }));
const open: EditorEvent[] = [
  { type: 'studyAreaOpened' },
  { type: 'apiResult', tag: 'fixtureBoundary', token: 0, result: ok(boundary) },
];
const drawn: EditorEvent[] = [
  ...open,
  ...boxEvents([
    { type: 'drawStart', at: mid(0.2, 0.2) },
    { type: 'drawMove', at: mid(0.6, 0.7) },
    { type: 'dragEnd' },
  ]),
];
const named: EditorEvent[] = [...drawn, { type: 'studyAreaName', name: '  Centro  ' }];
describe('study area slice', () => {
  it('reads the fixture boundary once, only with studyArea.prepare', () => {
    const env = testEnv();
    const a = drive(fresh(), env, [{ type: 'studyAreaOpened' }, { type: 'studyAreaOpened' }]);
    expect(a.effects.filter((e) => e.kind === 'api')).toEqual([
      expect.objectContaining({ tag: 'fixtureBoundary', endpoint: 'fixtureBoundary.get' }),
    ]);
    const denied = drive(fresh(), testEnv({ availability: availabilityFor(false) }), [
      { type: 'studyAreaOpened' },
      ...boxEvents([{ type: 'useWholeArea' }]),
    ]);
    expect(denied.effects.filter((e) => e.kind === 'api')).toEqual([]);
    expect(denied.state.studyArea?.box.box).toBeNull();
  });
  it('shows the server bounds and refuses box events before they arrive', () => {
    const early = drive(fresh(), testEnv(), [
      { type: 'studyAreaOpened' },
      ...boxEvents([{ type: 'useWholeArea' }]),
    ]);
    expect(early.state.studyArea?.box.box).toBeNull();
    const done = drive(fresh(), testEnv(), [...open, ...boxEvents([{ type: 'useWholeArea' }])]);
    expect(done.state.studyArea?.box.box).toEqual(f);
  });
  it('Prepare area is blocked in the documented order, with a reason', () => {
    const env = testEnv();
    const s = (events: EditorEvent[]) =>
      drive(fresh(), env, events).state.studyArea ?? INITIAL_SELECTOR;
    expect(prepareBlock(s([]))).toBe('noBounds');
    expect(prepareBlock(s(open))).toBe('noBox');
    expect(prepareBlock(s(drawn))).toBe('nameRequired');
    expect(prepareBlock(s(named))).toBeNull();
    const typedOutside = s([
      ...open,
      ...boxEvents([
        {
          type: 'typed',
          corners: { west: f.west - 1, south: f.south, east: f.east, north: f.north },
        },
      ]),
      { type: 'studyAreaName', name: 'x' },
    ]);
    expect(prepareBlock(typedOutside)).toBe('invalid');
    expect(selectorValidity(typedOutside)?.codes).toContain('OUTSIDE_FIXTURE_BOUNDARY');
  });
  it('sends exactly { name, boundary } with one idempotency key, for drawn, whole and typed boxes (R13.19)', () => {
    const requestFor = (events: EditorEvent[]) => {
      const out = drive(fresh(), testEnv(), [...events, { type: 'studyAreaPrepare' }]);
      const api = out.effects.find((e) => e.kind === 'api' && e.tag === 'areaCreate');
      if (api?.kind !== 'api') throw new Error('no request');
      return api;
    };
    const drawnReq = requestFor(named);
    expect(Object.keys(drawnReq.body as object).sort()).toEqual(['boundary', 'name']);
    expect((drawnReq.body as { name: string }).name).toBe('Centro');
    expect(drawnReq.idempotencyKey).toBe('key-1');
    expect(drawnReq.endpoint).toBe('areas.create');
    const box = drive(fresh(), testEnv(), drawn).state.studyArea?.box.box;
    if (box === null || box === undefined) throw new Error('no box');
    const typedReq = requestFor([
      ...open,
      ...boxEvents([{ type: 'typed', corners: box }]),
      { type: 'studyAreaName', name: 'Centro' },
    ]);
    // A typed box with the same corners sends the same body as the drawn one.
    expect(typedReq.body).toEqual(drawnReq.body);
    expect((typedReq.body as { boundary: unknown }).boundary).toEqual(boxDraftToPolygon(box));
    const whole = requestFor([
      ...open,
      ...boxEvents([{ type: 'useWholeArea' }]),
      { type: 'studyAreaName', name: 'Centro' },
    ]);
    expect(Object.keys(whole.body as object).sort()).toEqual(['boundary', 'name']);
  });
  it('a second Prepare press while in flight sends nothing', () => {
    const out = drive(fresh(), testEnv(), [
      ...named,
      { type: 'studyAreaPrepare' },
      { type: 'studyAreaPrepare' },
    ]);
    expect(out.effects.filter((e) => e.kind === 'api' && e.tag === 'areaCreate')).toHaveLength(1);
  });
  it('202 starts polling and announces the status; READY stops the poll', () => {
    const env = testEnv();
    const accepted = drive(fresh(), env, [
      ...named,
      { type: 'studyAreaPrepare' },
      {
        type: 'apiResult',
        tag: 'areaCreate',
        token: 0,
        result: ok(studyArea({ status: 'PENDING' }), 202),
      },
    ]);
    expect(accepted.effects).toContainEqual({
      kind: 'announce',
      key: 'editor.studyArea.status.PENDING',
    });
    expect(accepted.effects).toContainEqual({
      kind: 'pollSchedule',
      tag: 'areaPoll',
      delayMs: 2000,
    });
    const polled = drive(accepted.state, env, [
      { type: 'studyAreaPollDue' },
      {
        type: 'apiResult',
        tag: 'areaPoll',
        token: 0,
        result: ok(studyArea({ status: 'READY' })),
      },
    ]);
    expect(polled.effects).toContainEqual({
      kind: 'announce',
      key: 'editor.studyArea.status.READY',
    });
    expect(polled.effects).toContainEqual({ kind: 'pollStop', tag: 'areaPoll' });
    expect(polled.effects.some((e) => e.kind === 'api' && e.tag === 'areaPoll')).toBe(true);
    const tracking = polled.state.studyArea?.prepare;
    expect(tracking?.kind === 'tracking' && tracking.area.status).toBe('READY');
  });
  it('an unchanged status is not announced again', () => {
    const env = testEnv();
    const s1 = drive(fresh(), env, [
      ...named,
      { type: 'studyAreaPrepare' },
      {
        type: 'apiResult',
        tag: 'areaCreate',
        token: 0,
        result: ok(studyArea({ status: 'PREPARING' }), 202),
      },
    ]);
    const s2 = drive(s1.state, env, [
      {
        type: 'apiResult',
        tag: 'areaPoll',
        token: 0,
        result: ok(studyArea({ status: 'PREPARING' })),
      },
    ]);
    expect(s2.effects.some((e) => e.kind === 'announce')).toBe(false);
    expect(s2.effects).toContainEqual({ kind: 'pollSchedule', tag: 'areaPoll', delayMs: 2000 });
  });
  it('a server /boundary error is kept even though the local check passed (18.20)', () => {
    const env = testEnv();
    const out = drive(fresh(), env, [
      ...named,
      { type: 'studyAreaPrepare' },
      {
        type: 'apiResult',
        tag: 'areaCreate',
        token: 0,
        result: fail(
          'VALIDATION_ERROR',
          { fieldErrors: [{ path: '/boundary', code: 'SELF_INTERSECTING' }] },
          400,
        ),
      },
    ]);
    const prepare = out.state.studyArea?.prepare;
    expect(prepare?.kind === 'failed' && prepare.boundaryCode).toBe('SELF_INTERSECTING');
    expect(out.state.studyArea?.box.box).not.toBeNull();
  });
  it('Retry reuses the attempt key only when the error is retryable', () => {
    const env = testEnv();
    const failed = (retryable: boolean) =>
      drive(fresh(), env, [
        ...named,
        { type: 'studyAreaPrepare' },
        {
          type: 'apiResult',
          tag: 'areaCreate',
          token: 0,
          result: fail('SERVICE_UNAVAILABLE', { retryable }, 503),
        },
        { type: 'studyAreaRetry' },
      ]);
    const retried = failed(true).effects.filter((e) => e.kind === 'api' && e.tag === 'areaCreate');
    expect(retried).toHaveLength(2);
    expect(retried[1]?.kind === 'api' && retried[1].idempotencyKey).toBe('key-1');
    expect(
      failed(false).effects.filter((e) => e.kind === 'api' && e.tag === 'areaCreate'),
    ).toHaveLength(1);
  });
  it('FAILED keeps the box for a new attempt and stops polling', () => {
    const env = testEnv();
    const out = drive(fresh(), env, [
      ...named,
      { type: 'studyAreaPrepare' },
      {
        type: 'apiResult',
        tag: 'areaCreate',
        token: 0,
        result: ok(
          studyArea({
            status: 'FAILED',
            failure: { code: 'NETWORK_TOO_LARGE', correlationId: CORRELATION, reasons: [] },
          } as never),
          202,
        ),
      },
    ]);
    expect(out.effects).toContainEqual({ kind: 'pollStop', tag: 'areaPoll' });
    expect(out.state.studyArea?.box.box).not.toBeNull();
  });
  // --- PR #162 review fixes (findings 1, 2, 3, 12) ---
  const accepted = (env = testEnv()) =>
    drive(fresh(), env, [
      ...named,
      { type: 'studyAreaPrepare' },
      {
        type: 'apiResult',
        tag: 'areaCreate',
        token: 0,
        result: ok(studyArea({ status: 'PREPARING' }), 202),
      },
      { type: 'studyAreaPollDue' },
    ]);
  const pollResult = (result: unknown): EditorEvent => ({
    type: 'apiResult',
    tag: 'areaPoll',
    token: 0,
    result: result as never,
  });
  it.each([
    ['404 NOT_FOUND', fail('NOT_FOUND', {}, 404)],
    ['403 FORBIDDEN', fail('FORBIDDEN', {}, 403)],
    ['400 VALIDATION_ERROR', fail('VALIDATION_ERROR', {}, 400)],
  ])(
    'a non-retryable status read (%s) stops the poll, keeps the error and unlocks the box',
    (_name, result) => {
      const env = testEnv();
      const out = drive(accepted(env).state, env, [pollResult(result)]);
      expect(out.effects).toContainEqual({ kind: 'pollStop', tag: 'areaPoll' });
      expect(out.effects.some((e) => e.kind === 'pollSchedule')).toBe(false);
      const p = out.state.studyArea?.prepare;
      if (p?.kind !== 'tracking') throw new Error('not tracking');
      expect(p.pollStopped).toBe(true);
      expect(p.pollError?.envelope.correlationId).toBe(CORRELATION);
      expect(prepareBusy(p)).toBe(false);
      // A due timer after the stop reads nothing.
      expect(drive(out.state, env, [{ type: 'studyAreaPollDue' }]).effects).toEqual([]);
      // Not retryable: "Try again" does not read again.
      expect(drive(out.state, env, [{ type: 'studyAreaPollRetry' }]).effects).toEqual([]);
      // The box and the name unlock; Prepare starts a new attempt with a new key.
      const s = out.state.studyArea ?? INITIAL_SELECTOR;
      expect(prepareBlock(s)).toBeNull();
      const again = drive(out.state, env, [{ type: 'studyAreaPrepare' }]);
      const req = again.effects.find((e) => e.kind === 'api' && e.tag === 'areaCreate');
      expect(req?.kind === 'api' && req.idempotencyKey).toBe('key-2');
    },
  );
  it('retryable status reads keep polling with the error shown, then stop at MAX_FAILED_POLL_READS', () => {
    const env = testEnv();
    let state = accepted(env).state;
    for (let i = 1; i < MAX_FAILED_POLL_READS; i += 1) {
      const out = drive(state, env, [
        pollResult(fail('SERVICE_UNAVAILABLE', { retryable: true }, 503)),
      ]);
      const p = out.state.studyArea?.prepare;
      expect(p?.kind === 'tracking' && p.pollError?.envelope.code).toBe('SERVICE_UNAVAILABLE');
      expect(p?.kind === 'tracking' && p.pollStopped).toBe(false);
      expect(out.effects).toContainEqual({ kind: 'pollSchedule', tag: 'areaPoll', delayMs: 2000 });
      state = drive(out.state, env, [{ type: 'studyAreaPollDue' }]).state;
    }
    const last = drive(state, env, [
      pollResult(fail('SERVICE_UNAVAILABLE', { retryable: true }, 503)),
    ]);
    expect(last.effects).toContainEqual({ kind: 'pollStop', tag: 'areaPoll' });
    const p = last.state.studyArea?.prepare;
    expect(p?.kind === 'tracking' && p.pollStopped).toBe(true);
    // Retryable: "Try again" reads the status again, it does not create another study area.
    const resumed = drive(last.state, env, [{ type: 'studyAreaPollRetry' }]);
    const reads = resumed.effects.flatMap((e) => (e.kind === 'api' ? [e.endpoint] : []));
    expect(reads).toEqual(['areas.get']);
    const q = resumed.state.studyArea?.prepare;
    expect(q?.kind === 'tracking' && q.pollStopped).toBe(false);
  });
  it('FAILED unlocks the box and the name; a new attempt uses a new key', () => {
    const env = testEnv();
    const failedArea = drive(fresh(), env, [
      ...named,
      { type: 'studyAreaPrepare' },
      {
        type: 'apiResult',
        tag: 'areaCreate',
        token: 0,
        result: ok(
          studyArea({
            status: 'FAILED',
            failure: { code: 'NETWORK_TOO_LARGE', correlationId: CORRELATION, reasons: [] },
          } as never),
          202,
        ),
      },
    ]).state;
    const s = failedArea.studyArea ?? INITIAL_SELECTOR;
    expect(prepareBusy(s.prepare)).toBe(false);
    expect(prepareBlock(s)).toBeNull();
    // The name and the box accept edits again, and an edit drops the ended attempt.
    const renamed = drive(failedArea, env, [{ type: 'studyAreaName', name: 'Centro 2' }]).state;
    expect(renamed.studyArea?.name).toBe('Centro 2');
    expect(renamed.studyArea?.prepare.kind).toBe('idle');
    const moved = drive(failedArea, env, boxEvents([{ type: 'nudge', dir: 'left', large: false }]));
    expect(moved.state.studyArea?.box.box).not.toEqual(s.box.box);
    const retry = drive(renamed, env, [{ type: 'studyAreaPrepare' }]);
    const req = retry.effects.find((e) => e.kind === 'api' && e.tag === 'areaCreate');
    expect(req?.kind === 'api' && req.idempotencyKey).toBe('key-2');
    expect(req?.kind === 'api' && (req.body as { name: string }).name).toBe('Centro 2');
  });
  it('a name edit after a retryable failure drops the attempt, so Retry cannot resend the old key', () => {
    const env = testEnv();
    const failed = drive(fresh(), env, [
      ...named,
      { type: 'studyAreaPrepare' },
      {
        type: 'apiResult',
        tag: 'areaCreate',
        token: 0,
        result: fail('SERVICE_UNAVAILABLE', { retryable: true }, 503),
      },
    ]).state;
    const renamed = drive(failed, env, [{ type: 'studyAreaName', name: 'Otro nombre' }]).state;
    expect(renamed.studyArea?.prepare.kind).toBe('idle');
    expect(drive(renamed, env, [{ type: 'studyAreaRetry' }]).effects).toEqual([]);
    const fresh2 = drive(renamed, env, [{ type: 'studyAreaPrepare' }]);
    const req = fresh2.effects.find((e) => e.kind === 'api' && e.tag === 'areaCreate');
    expect(req?.kind === 'api' && req.idempotencyKey).toBe('key-2');
  });
  it('a result under another load token is dropped', () => {
    const out = drive(fresh(), testEnv(), [
      { type: 'studyAreaOpened' },
      { type: 'apiResult', tag: 'fixtureBoundary', token: 99, result: ok(boundary) },
    ]);
    expect(out.state.studyArea?.bounds.kind).toBe('loading');
  });
});
