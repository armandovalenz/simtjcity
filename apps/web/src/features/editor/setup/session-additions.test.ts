// Reducer additions of the Setup_Panel (scenario-setup-ux PR B): `demandRowAdded` with a cell,
// `demandStarterApplied`, the unsaved Demand_Draft guard, and a create-scenario edit after a failed
// attempt dropping that attempt (the Idempotency-Key must not outlive the body it was sent with).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { OdCell } from '@simtj/contracts';
import { demandDraftDirty } from '../session/editor-state';
import { guardDirty } from '../session/unsaved-guard';
import { availabilityFor, drive, must, testEnv } from '../testing/fixtures';
import { areaWithZones } from './testing/area-state';
import { odKey } from './model/types';
import { starterSet } from './trips/starter-state';
import { placesOf } from './model/places';
const env = testEnv();
function pair(state: ReturnType<typeof areaWithZones>): { out: string; inside: string } {
  const zs = must(state.zones.zoneSet).features;
  return {
    out: must(zs.find((f) => f.properties.kind === 'SURROUNDING')).properties.zoneId,
    inside: must(zs.find((f) => f.properties.kind === 'INTERNAL')).properties.zoneId,
  };
}
const cell = (o: string, d: string, v: number): OdCell => ({
  originZoneId: o,
  destinationZoneId: d,
  vehicleClass: 'passenger',
  vehiclesPerHour: v,
});
describe('demandRowAdded with a cell and demandStarterApplied', () => {
  it('adds one row for a known pair, and ignores a pair that already has a row', () => {
    const state = areaWithZones(env);
    const { out, inside } = pair(state);
    const one = drive(state, env, [{ type: 'demandRowAdded', cell: cell(out, inside, 40) }]).state;
    expect(one.demand.draft?.rows.map((r) => r.cell.vehiclesPerHour)).toEqual([40]);
    const again = drive(one, env, [{ type: 'demandRowAdded', cell: cell(out, inside, 99) }]).state;
    expect(again.demand.draft?.rows.map((r) => r.cell.vehiclesPerHour)).toEqual([40]);
  });
  it('rejects a cell for an unknown place and any add without od.addRow', () => {
    const state = areaWithZones(env);
    const { out, inside } = pair(state);
    expect(
      drive(state, env, [{ type: 'demandRowAdded', cell: cell('nope', inside, 1) }]).state,
    ).toBe(state);
    const denied = testEnv({ availability: availabilityFor(false) });
    expect(
      drive(state, denied, [{ type: 'demandRowAdded', cell: cell(out, inside, 1) }]).state,
    ).toBe(state);
    expect(
      drive(state, denied, [{ type: 'demandStarterApplied', cells: [cell(out, inside, 1)] }]).state,
    ).toBe(state);
  });
  it('the starter adds only pairs with no row and never changes a row the user typed', () => {
    const state = areaWithZones(env);
    const { out, inside } = pair(state);
    const typed = drive(state, env, [{ type: 'demandRowAdded', cell: cell(out, inside, 7) }]).state;
    const profile = must(typed.demand.draft).timeProfile;
    const starter = starterSet(placesOf(typed), profile);
    expect(starter.length).toBeGreaterThan(0);
    const after = drive(typed, env, [{ type: 'demandStarterApplied', cells: starter }]).state;
    const rows = must(after.demand.draft).rows;
    expect(
      rows.find((r) => odKey(r.cell) === odKey(cell(out, inside, 0)))?.cell.vehiclesPerHour,
    ).toBe(7);
    expect(new Set(rows.map((r) => odKey(r.cell))).size).toBe(rows.length);
    expect(new Set(rows.map((r) => r.rowKey)).size).toBe(rows.length);
    // Applying again changes nothing.
    expect(
      drive(after, env, [{ type: 'demandStarterApplied', cells: starter }]).state.demand.draft,
    ).toBe(after.demand.draft);
  });
  it('Property: starter application is idempotent and keeps one cell per pair', () => {
    const state = areaWithZones(env);
    const profile = must(state.demand.draft).timeProfile;
    const starter = starterSet(placesOf(state), profile);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 3 }), (times) => {
        let s = state;
        for (let i = 0; i < times; i += 1) {
          s = drive(s, env, [{ type: 'demandStarterApplied', cells: starter }]).state;
        }
        const rows = must(s.demand.draft).rows;
        expect(new Set(rows.map((r) => odKey(r.cell))).size).toBe(rows.length);
        expect(rows.length).toBe(times === 0 ? 0 : starter.length);
      }),
    );
  });
});
describe('the unsaved Demand_Draft guard (Area mode)', () => {
  it('is clean on arrival, dirty after an edit, and clean again once a build holds it', () => {
    const state = areaWithZones(env);
    expect(demandDraftDirty(state)).toBe(false);
    const { out, inside } = pair(state);
    const edited = drive(state, env, [
      { type: 'demandRowAdded', cell: cell(out, inside, 5) },
    ]).state;
    expect(demandDraftDirty(edited)).toBe(true);
    expect(guardDirty(edited, false, true)).toBe(true);
    expect(guardDirty(edited, false, false)).toBe(false);
    const built = {
      ...edited,
      demand: { ...edited.demand, build: { kind: 'ready' as const, build: {} as never } },
    };
    expect(demandDraftDirty(built)).toBe(false);
  });
  it('registers the beforeunload listener while the draft is dirty and removes it after', () => {
    const state = areaWithZones(env);
    const { out, inside } = pair(state);
    const dirty = drive(state, env, [{ type: 'demandRowAdded', cell: cell(out, inside, 5) }]);
    expect(dirty.effects).toContainEqual({ kind: 'beforeUnload', register: true });
    const row = must(dirty.state.demand.draft?.rows[0]);
    const clean = drive(dirty.state, env, [{ type: 'demandRowRemoved', rowKey: row.rowKey }]);
    expect(clean.effects).toContainEqual({ kind: 'beforeUnload', register: false });
  });
});
describe('create scenario after a failed attempt', () => {
  it('a name edit drops the failed attempt, so a retry never reuses its key with a new body', () => {
    const state = areaWithZones(env);
    const opened = drive(state, env, [{ type: 'createScenarioOpened', name: 'A' }]).state;
    const failed = {
      ...opened,
      createScenario: {
        ...must(opened.createScenario),
        selectedId: 'demand-x',
        submit: {
          kind: 'failed' as const,
          attempt: { key: 'key-old', kind: 'createScenario' } as never,
          error: {} as never,
        },
      },
    };
    const renamed = drive(failed, env, [{ type: 'createScenarioName', name: 'B' }]).state;
    expect(renamed.createScenario?.submit.kind).toBe('idle');
    const retried = drive(renamed, env, [{ type: 'createScenarioRetry' }]);
    expect(retried.state).toBe(renamed);
    expect(retried.effects).toEqual([]);
  });
});
