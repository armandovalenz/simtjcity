// @vitest-environment node
// Requirement 32.1, 32.4, 32.10: the item a menu acts on, its user-facing label, and the snapshot
// built from a real session state (reducer-driven fixtures, no map).
import { describe, expect, it } from 'vitest';
import { translateLocal, type EditorMessageKey } from '../i18n/editor-messages';
import { desireLineId } from '../demand/logic/desire-lines';
import { deriveControlAvailability } from '../session/control-permissions';
import { applyPatchSet } from '@simtj/scenario-engine';
import { drive, loadedState, loadedWithZones, testEnv } from '../testing/fixtures';
import { deriveMenuItems } from './menu-model';
import {
  buildMenuInput,
  positionOf,
  routeOf,
  selectionKey,
  targetLabel,
  targetOfState,
  zonesOfLine,
} from './menu-target';
const t = (key: EditorMessageKey, params?: Readonly<Record<string, string>>): string =>
  translateLocal('en-US', key as never, params);
const env = testEnv();
const allowed = deriveControlAvailability(() => true);
const sources = (state: ReturnType<typeof loadedState>, over = {}) => ({
  state,
  availability: allowed,
  effective:
    state.area === null || state.working === null
      ? null
      : applyPatchSet(state.area.context, state.working),
  joined: null,
  route: null,
  spin: true,
  ...over,
});
describe('Feature: 2d-editor context menu target (Requirement 32)', () => {
  it('is the selected road segment, intersection, bus stop or trip line, else the zone', () => {
    const base = loadedWithZones(env);
    expect(targetOfState(base)).toBeNull();
    const edge = drive(base, env, [{ type: 'select', selection: { kind: 'edge', id: 'L' } }]).state;
    expect(targetOfState(edge)).toEqual({ kind: 'edge', id: 'L' });
    const line = drive(base, env, [
      { type: 'desireLineHighlighted', lineId: 'x', label: 'x' },
    ]).state;
    expect(targetOfState(line)).toEqual({ kind: 'desireLine', id: 'x' });
    const zone = drive(base, env, [{ type: 'zoneHighlighted', zoneId: 'zone-centro' }]).state;
    expect(targetOfState(zone)).toEqual({ kind: 'zone', id: 'zone-centro' });
    expect(selectionKey(zone)).not.toBe(selectionKey(base));
    expect(selectionKey(edge)).not.toBe(selectionKey(zone));
  });
  it('labels an item by what the user sees: a street name, an ID, a zone name, an origin and destination', () => {
    const state = loadedWithZones(env);
    expect(targetLabel(state, { kind: 'edge', id: 'E' }, t)).toBe('Avenida Revolución');
    // A road segment without a name is called by its ID (the Spín prompts name it that way).
    expect(targetLabel(state, { kind: 'edge', id: '-E' }, t)).toBe('-E');
    expect(targetLabel(state, { kind: 'junction', id: 'a' }, t)).toBe('a');
    expect(targetLabel(state, { kind: 'stop', id: 'stop-a' }, t)).toBe('stop-a');
    expect(targetLabel(state, { kind: 'zone', id: 'zone-centro' }, t)).toBe('Centro');
    const id = desireLineId('zone-centro', 'zone-centro');
    expect(zonesOfLine(id)).toEqual(['zone-centro', 'zone-centro']);
    expect(targetLabel(state, { kind: 'desireLine', id }, t)).toBe('Centro to Centro');
    expect(zonesOfLine('%')).toBeNull();
    expect(zonesOfLine('plain')).toBeNull();
  });
  it('builds the snapshot of a road segment, an intersection with a signal and a stop', () => {
    const state = loadedWithZones(env);
    const edge = buildMenuInput({ kind: 'edge', id: 'L' }, sources(state));
    expect(edge.edge).toEqual({
      inStudyArea: true,
      direction: 'ONE_WAY_FORWARD',
      baseDirection: 'ONE_WAY_FORWARD',
    });
    expect(edge.gate).toEqual({ scenario: 'open', previewOpen: false, saveInFlight: false });
    expect(buildMenuInput({ kind: 'edge', id: 'F' }, sources(state)).edge?.inStudyArea).toBe(false);
    const signal = buildMenuInput({ kind: 'junction', id: 'b' }, sources(state));
    expect(signal.junction).toEqual({
      inStudyArea: true,
      signalized: true,
      baseSignalized: true,
      // No SUMO geometry in this fixture: the editor cannot verify sharing.
      removal: 'unknown',
      programReset: false,
      groupPhaseEdits: false,
    });
    const route = { stopIds: ['stop-a', 'stop-b'], isDraft: false };
    expect(buildMenuInput({ kind: 'stop', id: 'stop-a' }, sources(state, { route })).stop).toEqual({
      route,
    });
    expect(buildMenuInput({ kind: 'zone', id: 'zone-centro' }, sources(state)).zonesLoaded).toBe(
      true,
    );
  });
  it('reads an added signal from the Effective_Network, and a read-only session from the state', () => {
    const base = loadedWithZones(env);
    const added = drive(base, env, [
      { type: 'edit', action: { kind: 'addSignal', junctionId: 'a' } },
    ]).state;
    const input = buildMenuInput({ kind: 'junction', id: 'a' }, sources(added));
    expect(input.junction).toMatchObject({ signalized: true, baseSignalized: false });
    expect(deriveMenuItems(input).items[0]?.id).toBe('undoAddSignal');
    const readOnly = { ...base, readOnly: true };
    expect(buildMenuInput({ kind: 'edge', id: 'L' }, sources(readOnly)).gate.scenario).toBe(
      'readOnly',
    );
    const busy = { ...base, save: { kind: 'inFlight' } } as unknown as typeof base;
    expect(buildMenuInput({ kind: 'edge', id: 'L' }, sources(busy)).gate.saveInFlight).toBe(true);
    const noScenario = { ...base, mode: 'area' } as typeof base;
    expect(buildMenuInput({ kind: 'edge', id: 'L' }, sources(noScenario)).gate.scenario).toBe(
      'none',
    );
  });
  it('places each item on the map for the keyboard anchor', () => {
    const state = loadedWithZones(env);
    expect(positionOf(state, { kind: 'edge', id: 'E' })).toEqual([-117, 32.5]);
    expect(positionOf(state, { kind: 'junction', id: 'b' })).toEqual([-116.999, 32.5]);
    expect(positionOf(state, { kind: 'stop', id: 'stop-b' })).toEqual([-116.998, 32.5]);
    expect(positionOf(state, { kind: 'edge', id: 'nope' })).toBeNull();
    const zone = positionOf(state, { kind: 'zone', id: 'zone-centro' });
    expect(zone?.[0]).toBeCloseTo(-116.99965, 4);
    const id = desireLineId('zone-centro', 'zone-centro');
    expect(positionOf(state, { kind: 'desireLine', id })?.[1]).toBeCloseTo(32.5, 4);
  });
});
describe('Feature: 2d-editor context menu target for a bus route (#308)', () => {
  it('is the chosen route when nothing else is selected, and the selection wins over it', () => {
    const base = loadedWithZones(env);
    expect(targetOfState(base, 'osm-route-1')).toEqual({ kind: 'route', id: 'osm-route-1' });
    expect(targetOfState(base, 'no-such-route')).toBeNull();
    const edge = drive(base, env, [{ type: 'select', selection: { kind: 'edge', id: 'L' } }]).state;
    expect(targetOfState(edge, 'osm-route-1')).toEqual({ kind: 'edge', id: 'L' });
  });
  it('labels a route by its name, else its ID, and places it at its middle stop', () => {
    const base = loadedWithZones(env);
    const R = { kind: 'route', id: 'osm-route-1' } as const;
    expect(targetLabel(base, R, t)).toBe('osm-route-1');
    const named = {
      ...base,
      routeDraft: { routeId: 'r-new', name: 'Ruta Centro', stopIds: ['stop-b'], headwayMinutes: 8 },
    };
    expect(targetLabel(named, { kind: 'route', id: 'r-new' }, t)).toBe('Ruta Centro');
    expect(routeOf(named, 'r-new')?.stopIds).toEqual(['stop-b']);
    expect(positionOf(base, R)).toEqual([-117, 32.5]);
    expect(positionOf(named, { kind: 'route', id: 'r-new' })).toEqual([-116.998, 32.5]);
    expect(positionOf(base, { kind: 'route', id: 'nope' })).toBeNull();
  });
});
