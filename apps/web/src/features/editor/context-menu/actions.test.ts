// @vitest-environment node
// Requirement 32.6, 32.7, 32.10: what each action does, against recording dependencies. The editor
// tests in `ContextMenu.test.tsx` run the same actions through the real reducer.
import type { TransitRouteDef } from '@simtj/scenario-engine';
import { describe, expect, it, vi } from 'vitest';
import type { EditorState } from '../session/editor-state';
import type { EditorEvent } from '../session/events';
import {
  runAction,
  selectAndReveal,
  selectForMenu,
  selectTarget,
  type ActionDeps,
} from './actions';
import type { MenuInput, MenuTarget } from './menu-model';
interface Harness {
  readonly deps: ActionDeps;
  readonly calls: string[];
  readonly events: EditorEvent[];
}
function harness(
  state: Partial<{
    selection: { kind: string; id: string } | null;
    selectedZoneId: string | null;
    mode: string;
  }> = {},
  over: Partial<ActionDeps> = {},
): Harness {
  const calls: string[] = [];
  const events: EditorEvent[] = [];
  const fakeState = {
    mode: state.mode ?? 'version',
    selection: state.selection ?? null,
    zones: { selectedZoneId: state.selectedZoneId ?? null },
  } as unknown as EditorState;
  const deps: ActionDeps = {
    getState: () => fakeState,
    dispatch: (event) => {
      events.push(event);
      calls.push(`dispatch:${event.type}`);
    },
    tool: 'pointer',
    setTool: (tool) => calls.push(`setTool:${tool}`),
    route: null,
    saveRoute: (route) => calls.push(`saveRoute:${route.stopIds.join(',')}`),
    compose: (request) => calls.push(`compose:${request.text}`),
    zoomTo: (target) => calls.push(`zoomTo:${target.id}`),
    reveal: (target) => calls.push(`reveal:${JSON.stringify(target)}`),
    clearPendingFocus: () => calls.push('clearPendingFocus'),
    revealAdvanced: () => calls.push('revealAdvanced'),
    openDesireDialog: (id) => calls.push(`openDesire:${id}`),
    focusSoon: (id) => calls.push(`focus:${id}`),
    labelOf: (target) => `label-${target.id}`,
    announceKey: (key, target) => calls.push(`announce:${key}:${target.id}`),
    selectRoute: (routeId) => calls.push(`selectRoute:${routeId}`),
    ...over,
  };
  return { deps, calls, events };
}
const input = (target: MenuTarget, over: Partial<MenuInput> = {}): MenuInput => ({
  target,
  availability: {},
  gate: { scenario: 'open', previewOpen: false, saveInFlight: false },
  edge: null,
  junction: null,
  stop: null,
  zonesLoaded: true,
  demandLoaded: true,
  spin: true,
  ...over,
});
const edit = (h: Harness): unknown => (h.events[0] as { action?: unknown } | undefined)?.action;
const E: MenuTarget = { kind: 'edge', id: 'E' };
describe('Feature: 2d-editor context menu actions (Requirements 32.6, 32.7)', () => {
  it('Reverse sets the opposite one-way direction through an edit event', () => {
    const h = harness();
    const edge = {
      inStudyArea: true,
      direction: 'ONE_WAY_FORWARD',
      baseDirection: 'ONE_WAY_FORWARD',
    } as const;
    expect(runAction('reverse', input(E, { edge }), h.deps)).toEqual({ movedFocus: false });
    expect(h.events).toHaveLength(1);
    expect(edit(h)).toEqual({ kind: 'setDirection', edgeId: 'E', direction: 'ONE_WAY_REVERSE' });
  });
  it('Make one-way sets the baseline one-way direction, else forward; Make two-way sets two-way', () => {
    const forward = harness();
    runAction(
      'makeOneWay',
      input(E, { edge: { inStudyArea: true, direction: 'TWO_WAY', baseDirection: 'TWO_WAY' } }),
      forward.deps,
    );
    expect(edit(forward)).toEqual({
      kind: 'setDirection',
      edgeId: 'E',
      direction: 'ONE_WAY_FORWARD',
    });
    const back = harness();
    runAction(
      'makeOneWay',
      input(E, {
        edge: { inStudyArea: true, direction: 'TWO_WAY', baseDirection: 'ONE_WAY_REVERSE' },
      }),
      back.deps,
    );
    expect(edit(back)).toEqual({ kind: 'setDirection', edgeId: 'E', direction: 'ONE_WAY_REVERSE' });
    const two = harness();
    runAction('makeTwoWay', input(E), two.deps);
    expect(edit(two)).toEqual({ kind: 'setDirection', edgeId: 'E', direction: 'TWO_WAY' });
  });
  it.each([
    ['addSignal', 'addSignal'],
    ['restoreSignal', 'addSignal'],
    ['removeSignal', 'removeSignal'],
    ['undoAddSignal', 'removeSignal'],
  ] as const)('%s dispatches the %s edit', (id, kind) => {
    const h = harness();
    runAction(id, input({ kind: 'junction', id: 'b' }), h.deps);
    expect(edit(h)).toEqual({ kind, junctionId: 'b' });
    expect(h.events).toHaveLength(1);
  });
  it('Edit timing selects the intersection and moves focus to the signal controls', () => {
    const h = harness();
    expect(runAction('editTiming', input({ kind: 'junction', id: 'b' }), h.deps)).toEqual({
      movedFocus: true,
    });
    expect(h.calls).toEqual(['dispatch:select', 'focus:ed-signal-controls']);
  });
  it('Edit stop selects the bus stop, shows the route editor when the tool hides it, and focuses it', () => {
    const shown = harness();
    runAction('editStop', input({ kind: 'stop', id: 's1' }), shown.deps);
    expect(shown.calls).toEqual(['dispatch:select', 'focus:ed-transit-editor']);
    const hidden = harness({}, { tool: 'signals' });
    runAction('editStop', input({ kind: 'stop', id: 's1' }), hidden.deps);
    expect(hidden.calls).toEqual(['dispatch:select', 'setTool:stops', 'focus:ed-transit-editor']);
  });
  it('Remove from route saves the edited route without the stop', () => {
    const route: TransitRouteDef = {
      routeId: 'r',
      stopIds: ['s1', 's2', 's3'],
      headwayMinutes: 10,
    };
    const h = harness({}, { route });
    runAction('removeFromRoute', input({ kind: 'stop', id: 's2' }), h.deps);
    expect(h.calls).toEqual(['saveRoute:s1,s3']);
  });
  it('Zoom to zooms and announces', () => {
    const h = harness();
    runAction('zoomTo', input(E), h.deps);
    expect(h.calls).toEqual(['zoomTo:E', 'announce:zoomed:E']);
  });
});
describe('Feature: 2d-editor context menu navigation actions (Requirements 32.7, 32.10)', () => {
  it('Edit on a zone selects it and opens the places dialog on it', () => {
    const area = harness({ mode: 'area' });
    runAction('editZone', input({ kind: 'zone', id: 'z1' }), area.deps);
    expect(area.calls).toEqual([
      'dispatch:zoneHighlighted',
      'reveal:{"step":"places","focus":"field:place:z1"}',
    ]);
    // In a scenario version the zones live under "Advanced": opened first, request dropped after.
    const version = harness({ mode: 'version' }, {});
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      cb();
      return 1;
    });
    runAction('editZone', input({ kind: 'zone', id: 'z1' }), version.deps);
    vi.unstubAllGlobals();
    expect(version.calls).toEqual([
      'dispatch:zoneHighlighted',
      'revealAdvanced',
      'reveal:{"step":"places","focus":"field:place:z1"}',
      'clearPendingFocus',
    ]);
  });
  it('Edit on a trip line and Show trips on a zone open the trips dialog', () => {
    const line = harness({ mode: 'area' });
    runAction('editLine', input({ kind: 'desireLine', id: 'l1' }), line.deps);
    expect(line.calls).toEqual([
      'dispatch:desireLineHighlighted',
      'reveal:{"step":"trips","tripsView":"advanced","focus":"field:tripVolume"}',
    ]);
    const zone = harness({ mode: 'area' });
    runAction('showTrips', input({ kind: 'zone', id: 'z1' }), zone.deps);
    expect(zone.calls).toEqual([
      'dispatch:zoneHighlighted',
      'reveal:{"step":"trips","tripsView":"advanced","focus":"field:tripVolume"}',
    ]);
  });
  it('Show trips on a trip line reopens the trips-on-the-map dialog on that line', () => {
    const h = harness({ mode: 'area' });
    runAction('showTrips', input({ kind: 'desireLine', id: 'l1' }), h.deps);
    expect(h.calls).toEqual([
      'dispatch:desireLineHighlighted',
      'reveal:{"step":"trips","tripsView":"advanced"}',
      'openDesire:l1',
    ]);
  });
  it('Ask Spín selects the item first, then composes the chosen text, and sends nothing else', () => {
    const h = harness();
    const result = runAction('askSpin', input(E), h.deps, { prompt: 'Explain road segment E.' });
    expect(result).toEqual({ movedFocus: true });
    expect(h.calls).toEqual([
      'dispatch:select',
      'compose:Explain road segment E.',
      'announce:spin:E',
    ]);
  });
  it('Ask Spín does not select again when the item is already selected, and does nothing without a bridge', () => {
    const selected = harness({ selection: { kind: 'edge', id: 'E' } });
    runAction('askSpin', input(E), selected.deps, { prompt: 'Q' });
    expect(selected.calls).toEqual(['compose:Q', 'announce:spin:E']);
    const none = harness({}, { compose: null });
    runAction('askSpin', input(E), none.deps, { prompt: 'Q' });
    expect(none.calls).toEqual([]);
  });
  it('selects each kind through its own event and skips an item that already is the selection', () => {
    const cases: Array<[MenuTarget, string]> = [
      [{ kind: 'edge', id: 'E' }, 'select'],
      [{ kind: 'junction', id: 'a' }, 'select'],
      [{ kind: 'stop', id: 's' }, 'select'],
      [{ kind: 'zone', id: 'z' }, 'zoneHighlighted'],
      [{ kind: 'desireLine', id: 'l' }, 'desireLineHighlighted'],
    ];
    for (const [target, type] of cases) {
      const h = harness();
      selectTarget(h.deps, target);
      expect(h.events.map((e) => e.type)).toEqual([type]);
    }
    const already = harness({ selectedZoneId: 'z' });
    selectTarget(already.deps, { kind: 'zone', id: 'z' });
    expect(already.events).toEqual([]);
  });
  it('a right-click selects road segments, intersections, bus stops and lines, but not a zone', () => {
    const zone = harness();
    expect(selectForMenu(zone.deps, { kind: 'zone', id: 'z' })).toEqual({ kind: 'zone', id: 'z' });
    expect(zone.events).toEqual([]);
    const edge = harness();
    selectForMenu(edge.deps, E);
    expect(edge.events.map((e) => e.type)).toEqual(['select']);
  });
});
describe('Feature: 2d-editor bus routes and overlays from the map (#308)', () => {
  const R: MenuTarget = { kind: 'route', id: 'r-7' };
  it('selecting a route clears the session selection and makes it the chosen route', () => {
    const h = harness({ selection: { kind: 'edge', id: 'E' } });
    expect(selectForMenu(h.deps, R)).toEqual(R);
    expect(h.calls).toEqual(['dispatch:selectionCleared', 'selectRoute:r-7']);
  });
  it('selecting a route with nothing selected dispatches nothing', () => {
    const h = harness();
    selectTarget(h.deps, R);
    expect(h.calls).toEqual(['selectRoute:r-7']);
  });
  it('Edit on a route opens the route editor, switching tool only when it is hidden', () => {
    const shown = harness();
    expect(runAction('editLine', input(R), shown.deps).movedFocus).toBe(true);
    expect(shown.calls).toEqual(['selectRoute:r-7', 'focus:ed-transit-editor']);
    const hidden = harness({}, { tool: 'signals' });
    runAction('editLine', input(R), hidden.deps);
    expect(hidden.calls).toEqual(['selectRoute:r-7', 'setTool:routes', 'focus:ed-transit-editor']);
  });
  it('Ask Spín on a route selects it first, so its ID is in Spín context, then composes', () => {
    const h = harness();
    runAction('askSpin', input(R), h.deps, { prompt: 'Q' });
    expect(h.calls).toEqual(['selectRoute:r-7', 'compose:Q', 'announce:spin:r-7']);
  });
  it('a left click on a zone selects it and opens the places step', () => {
    const h = harness();
    selectAndReveal(h.deps, { kind: 'zone', id: 'z' });
    expect(h.calls).toEqual([
      'dispatch:zoneHighlighted',
      'revealAdvanced',
      'reveal:{"step":"places"}',
    ]);
  });
  it('a left click on a trip line selects it and opens its row in the trips dialog', () => {
    const h = harness({ mode: 'area' });
    selectAndReveal(h.deps, { kind: 'desireLine', id: 'l' });
    expect(h.calls).toEqual([
      'dispatch:desireLineHighlighted',
      'reveal:{"step":"trips","tripsView":"advanced"}',
      'openDesire:l',
    ]);
  });
  it('a left click on a route only selects it: the route editor already shows it', () => {
    const h = harness();
    selectAndReveal(h.deps, R);
    expect(h.calls).toEqual(['selectRoute:r-7']);
  });
});
