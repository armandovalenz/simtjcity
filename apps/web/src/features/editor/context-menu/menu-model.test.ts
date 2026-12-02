// @vitest-environment node
// Requirement 32.4 to 32.6: which actions each kind of item lists, and why one is disabled. Examples
// with explicit inputs; the property test of the whole table is in `menu-model.property-60.test.ts`.
import { describe, expect, it } from 'vitest';
import {
  deriveMenuItems,
  oneWayTarget,
  oppositeDirection,
  type MenuInput,
  type MenuTarget,
} from './menu-model';
const ALLOWED: Readonly<Record<string, boolean>> = {
  'direction.set': true,
  'direction.reverse': true,
  'signal.add': true,
  'signal.remove': true,
  'signal.setPhase': true,
  'transit.edit': true,
  'zones.name': true,
  'od.cells': true,
};
const base = (target: MenuTarget, over: Partial<MenuInput> = {}): MenuInput => ({
  target,
  availability: ALLOWED,
  gate: { scenario: 'open', previewOpen: false, saveInFlight: false },
  edge: null,
  junction: null,
  stop: null,
  zonesLoaded: true,
  demandLoaded: true,
  spin: true,
  ...over,
});
const summary = (input: MenuInput): string[] =>
  deriveMenuItems(input).items.map((i) => `${i.id}:${i.enabled ? 'on' : (i.reason ?? '?')}`);
const edge = (
  direction: 'ONE_WAY_FORWARD' | 'ONE_WAY_REVERSE' | 'TWO_WAY',
  inStudyArea = true,
) => ({
  inStudyArea,
  direction,
  baseDirection: direction,
});
describe('Feature: 2d-editor context menu items (Requirement 32)', () => {
  it('a one-way road segment offers Reverse and Make two-way, then Spín and Zoom to', () => {
    const input = base({ kind: 'edge', id: 'E' }, { edge: edge('ONE_WAY_FORWARD') });
    expect(summary(input)).toEqual(['reverse:on', 'makeTwoWay:on', 'askSpin:on', 'zoomTo:on']);
  });
  it('a two-way road segment offers Make one-way and disables Reverse with the engine rule', () => {
    const input = base({ kind: 'edge', id: 'E' }, { edge: edge('TWO_WAY') });
    expect(summary(input)).toEqual(['reverse:twoWay', 'makeOneWay:on', 'askSpin:on', 'zoomTo:on']);
  });
  it('a road segment outside the study area disables both edits with that reason', () => {
    const input = base({ kind: 'edge', id: 'F' }, { edge: edge('ONE_WAY_FORWARD', false) });
    expect(summary(input).slice(0, 2)).toEqual([
      'reverse:outsideStudyArea',
      'makeTwoWay:outsideStudyArea',
    ]);
  });
  it('names permission before every other reason', () => {
    const input = base(
      { kind: 'edge', id: 'E' },
      {
        edge: edge('TWO_WAY', false),
        availability: {},
        gate: { scenario: 'none', previewOpen: true, saveInFlight: true },
      },
    );
    expect(summary(input).slice(0, 2)).toEqual(['reverse:permission', 'makeOneWay:permission']);
  });
  it('orders the other reasons: no scenario, preview, save in flight, study area, engine rule', () => {
    const edgeInput = (gate: MenuInput['gate'], inStudyArea: boolean): string =>
      summary(base({ kind: 'edge', id: 'E' }, { edge: edge('TWO_WAY', inStudyArea), gate }))[0] ??
      '';
    const open = { scenario: 'open', previewOpen: false, saveInFlight: false } as const;
    expect(
      edgeInput({ ...open, scenario: 'none', previewOpen: true, saveInFlight: true }, false),
    ).toBe('reverse:noScenario');
    expect(edgeInput({ ...open, previewOpen: true, saveInFlight: true }, false)).toBe(
      'reverse:previewOpen',
    );
    expect(edgeInput({ ...open, saveInFlight: true }, false)).toBe('reverse:saveInFlight');
    expect(edgeInput(open, false)).toBe('reverse:outsideStudyArea');
    expect(edgeInput(open, true)).toBe('reverse:twoWay');
  });
  it('an intersection without a signal offers Add traffic signal; a removed base signal offers Restore', () => {
    const junction = {
      inStudyArea: true,
      signalized: false,
      baseSignalized: false,
      removal: 'ok',
      programReset: false,
      groupPhaseEdits: false,
    } as const;
    expect(summary(base({ kind: 'junction', id: 'a' }, { junction }))).toEqual([
      'addSignal:on',
      'askSpin:on',
      'zoomTo:on',
    ]);
    expect(
      summary(
        base({ kind: 'junction', id: 'b' }, { junction: { ...junction, baseSignalized: true } }),
      )[0],
    ).toBe('restoreSignal:on');
  });
  it('an intersection with a signal offers Edit timing and Remove traffic signal', () => {
    const junction = {
      inStudyArea: true,
      signalized: true,
      baseSignalized: true,
      removal: 'ok',
      programReset: false,
      groupPhaseEdits: false,
    } as const;
    expect(summary(base({ kind: 'junction', id: 'b' }, { junction }))).toEqual([
      'editTiming:on',
      'removeSignal:on',
      'askSpin:on',
      'zoomTo:on',
    ]);
  });
  it('a joined signal can be removed, unless the group has timing edits; an unverified one can too', () => {
    const junction = {
      inStudyArea: true,
      signalized: true,
      baseSignalized: true,
      programReset: false,
      groupPhaseEdits: false,
    } as const;
    const removeOf = (facts: object): string | undefined =>
      summary(
        base(
          { kind: 'junction', id: 'b' },
          { junction: { ...junction, removal: 'joined', ...facts } },
        ),
      )[1];
    expect(removeOf({})).toBe('removeSignal:on');
    expect(removeOf({ groupPhaseEdits: true })).toBe('removeSignal:joinedSignal');
    expect(
      summary(
        base({ kind: 'junction', id: 'b' }, { junction: { ...junction, removal: 'unknown' } }),
      )[1],
    ).toBe('removeSignal:on');
  });
  it('Edit timing is disabled with its own reason on a signal whose program is reset', () => {
    const junction = {
      inStudyArea: true,
      signalized: true,
      baseSignalized: true,
      removal: 'joined',
      programReset: true,
      groupPhaseEdits: false,
    } as const;
    expect(summary(base({ kind: 'junction', id: 'b' }, { junction }))[0]).toBe(
      'editTiming:signalReset',
    );
  });
  it('a signal added in this draft offers Undo add instead of Edit timing', () => {
    const junction = {
      inStudyArea: true,
      signalized: true,
      baseSignalized: false,
      removal: 'ok',
      programReset: false,
      groupPhaseEdits: false,
    } as const;
    expect(summary(base({ kind: 'junction', id: 'a' }, { junction }))).toEqual([
      'undoAddSignal:on',
      'askSpin:on',
      'zoomTo:on',
    ]);
  });
  it('a bus stop offers Edit stop and Remove from route only when the edited route holds it', () => {
    const stop = (stopIds: string[], isDraft = false) => ({ route: { stopIds, isDraft } });
    const target = { kind: 'stop', id: 's2' } as const;
    expect(summary(base(target, { stop: stop(['s1', 's2', 's3']) }))).toEqual([
      'editStop:on',
      'removeFromRoute:on',
      'askSpin:on',
    ]);
    expect(summary(base(target, { stop: stop(['s1', 's3']) }))[1]).toBe(
      'removeFromRoute:notOnRoute',
    );
    expect(summary(base(target, { stop: { route: null } }))[1]).toBe('removeFromRoute:notOnRoute');
    // A saved route keeps 2 stops at least; a draft route may drop to one.
    expect(summary(base(target, { stop: stop(['s1', 's2']) }))[1]).toBe(
      'removeFromRoute:tooFewStops',
    );
    expect(summary(base(target, { stop: stop(['s1', 's2'], true) }))[1]).toBe('removeFromRoute:on');
  });
  it('a zone and a trip line offer Edit, Show trips and Spín', () => {
    expect(summary(base({ kind: 'zone', id: 'z1' }))).toEqual([
      'editZone:on',
      'showTrips:on',
      'askSpin:on',
    ]);
    expect(summary(base({ kind: 'desireLine', id: 'l1' }))).toEqual([
      'editLine:on',
      'showTrips:on',
      'askSpin:on',
    ]);
  });
  it('disables Edit by permission and everything by what is not loaded', () => {
    expect(summary(base({ kind: 'zone', id: 'z1' }, { availability: {} }))[0]).toBe(
      'editZone:permission',
    );
    expect(
      summary(base({ kind: 'zone', id: 'z1' }, { zonesLoaded: false, demandLoaded: false })).slice(
        0,
        2,
      ),
    ).toEqual(['editZone:zonesUnavailable', 'showTrips:demandUnavailable']);
    expect(
      summary(base({ kind: 'desireLine', id: 'l1' }, { demandLoaded: false })).slice(0, 2),
    ).toEqual(['editLine:demandUnavailable', 'showTrips:demandUnavailable']);
  });
  it('drops the Spín item without a bridge, and every item keeps its other actions', () => {
    const input = base({ kind: 'edge', id: 'E' }, { edge: edge('ONE_WAY_FORWARD'), spin: false });
    expect(summary(input)).toEqual(['reverse:on', 'makeTwoWay:on', 'zoomTo:on']);
  });
  it('has a reason exactly when an item is disabled', () => {
    const items = deriveMenuItems(
      base({ kind: 'edge', id: 'E' }, { edge: edge('TWO_WAY'), availability: {} }),
    ).items;
    for (const item of items) expect(item.reason === null).toBe(item.enabled);
  });
  it('Make one-way sets the baseline one-way direction, else forward; Reverse flips', () => {
    expect(oneWayTarget('TWO_WAY')).toBe('ONE_WAY_FORWARD');
    expect(oneWayTarget('ONE_WAY_REVERSE')).toBe('ONE_WAY_REVERSE');
    expect(oppositeDirection('ONE_WAY_FORWARD')).toBe('ONE_WAY_REVERSE');
    expect(oppositeDirection('ONE_WAY_REVERSE')).toBe('ONE_WAY_FORWARD');
    expect(oppositeDirection('TWO_WAY')).toBe('TWO_WAY');
  });
});
describe('Feature: 2d-editor context menu for a bus route (#308)', () => {
  const R: MenuTarget = { kind: 'route', id: 'r-7' };
  it('offers Edit, Ask Spín and Zoom to', () => {
    expect(summary(base(R))).toEqual(['editLine:on', 'askSpin:on', 'zoomTo:on']);
  });
  it('disables Edit with the session reason, keeps Ask Spín and Zoom to', () => {
    expect(summary(base(R, { availability: {} }))).toEqual([
      'editLine:permission',
      'askSpin:on',
      'zoomTo:on',
    ]);
    const noScenario = base(R, {
      gate: { scenario: 'none', previewOpen: false, saveInFlight: false },
    });
    expect(summary(noScenario)[0]).toBe('editLine:noScenario');
    const preview = base(R, { gate: { scenario: 'open', previewOpen: true, saveInFlight: false } });
    expect(summary(preview)[0]).toBe('editLine:previewOpen');
  });
  it('hides Ask Spín without a Helper bridge', () => {
    expect(summary(base(R, { spin: false }))).toEqual(['editLine:on', 'zoomTo:on']);
  });
});
