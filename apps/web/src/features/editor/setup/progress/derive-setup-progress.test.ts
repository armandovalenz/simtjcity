import { describe, expect, it } from 'vitest';
import {
  EMPTY_SETUP_INPUTS,
  deriveSetupProgress,
  isBuildStale,
  type SetupInputs,
  type StepId,
  type StepStatus,
} from './derive-setup-progress';
const statuses = (i: SetupInputs): Record<StepId, StepStatus> =>
  Object.fromEntries(deriveSetupProgress(i).steps.map((s) => [s.id, s.status])) as Record<
    StepId,
    StepStatus
  >;
const outside = (over: Partial<SetupInputs['surrounding'][number]> = {}) => ({
  zoneId: 'z-out',
  name: 'Acceso oeste',
  usesAsOrigin: true,
  usesAsDestination: true,
  entranceCount: 1,
  exitCount: 1,
  ...over,
});
const ready: SetupInputs = {
  ...EMPTY_SETUP_INPUTS,
  areaStatus: 'READY',
  zoneSetReady: true,
  zoneSetRevisionId: 'zones-a',
  internalZoneCount: 1,
  totalZoneCount: 2,
  surrounding: [outside()],
  positiveCellCount: 2,
  draftCellCount: 2,
  totalTrips: 400,
  draftFingerprint: 'fp-1',
  build: { kind: 'succeeded', zoneSetRevisionId: 'zones-a', draftFingerprint: 'fp-1' },
};
describe('deriveSetupProgress status rules', () => {
  it('blank study area: Area is todo, the rest are blocked by their predecessor', () => {
    const p = deriveSetupProgress(EMPTY_SETUP_INPUTS);
    expect(p.steps.map((s) => s.status)).toEqual([
      'todo',
      'blocked',
      'blocked',
      'blocked',
      'blocked',
      'blocked',
    ]);
    expect(p.steps[1]).toMatchObject({
      blockedBy: 'area',
      reasonKey: 'editor.setup.blockedBy.area',
    });
    expect(p.current).toBe('area');
  });
  it('area: READY is done, in-flight statuses are ready, FAILED is ready with its own summary', () => {
    expect(statuses({ ...EMPTY_SETUP_INPUTS, areaStatus: 'READY' }).area).toBe('done');
    for (const s of ['PENDING', 'PREPARING', 'VALIDATING'] as const) {
      expect(statuses({ ...EMPTY_SETUP_INPUTS, areaStatus: s }).area).toBe('ready');
    }
    const failed = deriveSetupProgress({ ...EMPTY_SETUP_INPUTS, areaStatus: 'FAILED' }).steps[0];
    expect(failed).toMatchObject({
      status: 'ready',
      summaryKey: 'editor.setup.summary.area.failed',
    });
  });
  it('places: needs a READY zone set with at least one internal zone', () => {
    const base = { ...EMPTY_SETUP_INPUTS, areaStatus: 'READY' as const };
    expect(statuses(base).places).toBe('todo');
    expect(statuses({ ...base, totalZoneCount: 1, internalZoneCount: 1 }).places).toBe('ready');
    expect(
      statuses({ ...base, totalZoneCount: 1, internalZoneCount: 1, zoneSetReady: true }).places,
    ).toBe('done');
    expect(
      statuses({ ...base, totalZoneCount: 1, internalZoneCount: 0, zoneSetReady: true }).places,
    ).toBe('ready');
  });
  it('entrances: done when every outside place has at least one marked road segment', () => {
    expect(statuses({ ...ready, surrounding: [outside({ exitCount: 0 })] }).entrances).toBe('done');
    expect(statuses({ ...ready, surrounding: [outside({ entranceCount: 0 })] }).entrances).toBe(
      'done',
    );
    const none = outside({ entranceCount: 0, exitCount: 0 });
    expect(statuses({ ...ready, surrounding: [outside(), none] }).entrances).toBe('ready');
  });
  it('trips: done with a positive cell and no error', () => {
    expect(statuses(ready).trips).toBe('done');
    expect(statuses({ ...ready, draftHasErrors: true }).trips).toBe('ready');
    expect(statuses({ ...ready, positiveCellCount: 0, draftCellCount: 0 }).trips).toBe('todo');
    expect(statuses({ ...ready, positiveCellCount: 0, draftCellCount: 3 }).trips).toBe('ready');
  });
  it('build: none, in flight, failed, succeeded and stale', () => {
    expect(statuses({ ...ready, build: { kind: 'none' } }).build).toBe('todo');
    expect(statuses({ ...ready, build: { kind: 'inFlight' } }).build).toBe('ready');
    expect(statuses({ ...ready, build: { kind: 'failed' } }).build).toBe('ready');
    expect(statuses(ready).build).toBe('done');
    const changedZones = { ...ready, zoneSetRevisionId: 'zones-b' };
    expect(isBuildStale(changedZones)).toBe(true);
    const stale = deriveSetupProgress(changedZones).steps.find((s) => s.id === 'build');
    expect(stale).toMatchObject({ status: 'stale', reasonKey: 'editor.setup.stale.build' });
    expect(statuses({ ...ready, draftFingerprint: 'fp-2' }).build).toBe('stale');
  });
  it('Entrances and Trips are each blocked only by Places and never by each other', () => {
    const noPlaces = { ...ready, zoneSetReady: false };
    const p = deriveSetupProgress(noPlaces);
    expect(p.steps[2]).toMatchObject({ id: 'entrances', status: 'blocked', blockedBy: 'places' });
    expect(p.steps[3]).toMatchObject({ id: 'trips', status: 'blocked', blockedBy: 'places' });
    // Trips not done leaves Entrances open; Entrances not done leaves Trips open.
    const noTrips = statuses({ ...ready, positiveCellCount: 0, draftCellCount: 0 });
    expect(noTrips.entrances).toBe('done');
    expect(noTrips.trips).toBe('todo');
    const noEntrances = statuses({
      ...ready,
      surrounding: [outside({ entranceCount: 0, exitCount: 0 })],
    });
    expect(noEntrances.entrances).toBe('ready');
    expect(noEntrances.trips).toBe('done');
    expect(noEntrances.build).toBe('blocked');
  });
  it('Build is blocked by Entrances or Trips, naming the first one that is not done', () => {
    const noTrips = deriveSetupProgress({ ...ready, positiveCellCount: 0, draftCellCount: 0 });
    expect(noTrips.steps[4]).toMatchObject({ status: 'blocked', blockedBy: 'trips' });
    const both = deriveSetupProgress({
      ...ready,
      positiveCellCount: 0,
      draftCellCount: 0,
      surrounding: [outside({ entranceCount: 0, exitCount: 0 })],
    });
    expect(both.steps[4]).toMatchObject({ status: 'blocked', blockedBy: 'entrances' });
  });
  it('a direction mismatch keeps Entrances done but blocks Build only', () => {
    // The place has an entrance but no exit, and trips go to it.
    const mismatch = { ...ready, surrounding: [outside({ exitCount: 0 })] };
    const p = deriveSetupProgress(mismatch);
    expect(p.steps.map((s) => s.status)).toEqual([
      'done',
      'done',
      'done',
      'done',
      'blocked',
      'blocked',
    ]);
    expect(p.steps[4]).toMatchObject({
      blockedBy: 'entrances',
      reasonKey: 'editor.setup.blockedBy.mismatch',
    });
    expect(p.current).toBe('entrances');
  });
  it('a stale build blocks Create until it is rebuilt (the earlier build is not discarded)', () => {
    const p = deriveSetupProgress({ ...ready, draftFingerprint: 'fp-2' });
    expect(p.steps[5]).toMatchObject({ status: 'blocked', blockedBy: 'build' });
    expect(p.current).toBe('build');
  });
  it('create: done when a scenario exists; everything done keeps current at create', () => {
    const all = deriveSetupProgress({ ...ready, scenarioExists: true });
    expect(all.steps.every((s) => s.status === 'done')).toBe(true);
    expect(all.current).toBe('create');
    // A scenario implies every earlier step, even when the session has loaded nothing about them.
    const bare = deriveSetupProgress({ ...EMPTY_SETUP_INPUTS, scenarioExists: true });
    expect(bare.steps.every((s) => s.status === 'done')).toBe(true);
    expect(deriveSetupProgress(ready).steps[5]?.status).toBe('ready');
  });
  it('places summary names the number of places that miss an entrance or exit', () => {
    const p = deriveSetupProgress({ ...ready, surrounding: [outside({ entranceCount: 0 })] });
    expect(p.steps[1]).toMatchObject({
      summaryKey: 'editor.setup.summary.places.missing',
      summaryParams: { places: 2, missing: 1 },
    });
  });
});
