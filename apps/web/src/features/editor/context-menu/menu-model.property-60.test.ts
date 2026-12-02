// @vitest-environment node
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  deriveMenuItems,
  type ActionId,
  type DisabledReason,
  type MenuInput,
  type TargetKind,
} from './menu-model';
const KINDS: readonly TargetKind[] = ['edge', 'junction', 'stop', 'route', 'zone', 'desireLine'];
const DIRECTIONS = ['ONE_WAY_FORWARD', 'ONE_WAY_REVERSE', 'TWO_WAY'] as const;
const CONTROLS = [
  'direction.set',
  'direction.reverse',
  'signal.add',
  'signal.remove',
  'signal.setPhase',
  'transit.edit',
  'zones.name',
  'od.cells',
] as const;
const arbInput: fc.Arbitrary<MenuInput> = fc
  .record({
    kind: fc.constantFrom(...KINDS),
    id: fc.stringMatching(/^[a-z][a-z0-9-]{0,7}$/),
    allowed: fc.record(
      Object.fromEntries(CONTROLS.map((c) => [c, fc.boolean()])) as Record<
        (typeof CONTROLS)[number],
        fc.Arbitrary<boolean>
      >,
    ),
    scenario: fc.constantFrom('open', 'none', 'readOnly'),
    previewOpen: fc.boolean(),
    saveInFlight: fc.boolean(),
    edge: fc.record({
      inStudyArea: fc.boolean(),
      direction: fc.constantFrom(...DIRECTIONS),
      baseDirection: fc.constantFrom(...DIRECTIONS),
    }),
    junction: fc.record({
      inStudyArea: fc.boolean(),
      signalized: fc.boolean(),
      baseSignalized: fc.boolean(),
      removal: fc.constantFrom('ok', 'joined', 'unknown'),
      programReset: fc.boolean(),
      groupPhaseEdits: fc.boolean(),
    }),
    routeStops: fc.option(
      fc.uniqueArray(fc.stringMatching(/^[a-z][a-z0-9-]{0,7}$/), { maxLength: 6 }),
      {
        nil: null,
      },
    ),
    isDraft: fc.boolean(),
    holds: fc.boolean(),
    zonesLoaded: fc.boolean(),
    demandLoaded: fc.boolean(),
    spin: fc.boolean(),
  })
  .map((r) => ({
    target: { kind: r.kind, id: r.id },
    availability: r.allowed,
    gate: { scenario: r.scenario, previewOpen: r.previewOpen, saveInFlight: r.saveInFlight },
    edge: r.kind === 'edge' ? r.edge : null,
    junction: r.kind === 'junction' ? r.junction : null,
    stop:
      r.kind === 'stop'
        ? {
            route:
              r.routeStops === null
                ? null
                : // Half the generated routes hold the stop, so both branches are reached.
                  {
                    stopIds: [
                      ...r.routeStops.filter((s) => s !== r.id),
                      ...(r.holds ? [r.id] : []),
                    ],
                    isDraft: r.isDraft,
                  },
          }
        : null,
    zonesLoaded: r.zonesLoaded,
    demandLoaded: r.demandLoaded,
    spin: r.spin,
  }));
type Row = readonly [ActionId, DisabledReason | null];
/**
 * The same table written as a decision list per action: each action has the ordered checks that
 * block it, and the first check that holds names the reason. Independent of the implementation's
 * helper functions.
 */
function reference(input: MenuInput): Row[] {
  const { kind, id } = input.target;
  const g = input.gate;
  const allowed = (c: string): boolean => input.availability[c] === true;
  const blocked = (
    control: string,
    extra: ReadonlyArray<readonly [boolean, DisabledReason]>,
  ): DisabledReason | null => {
    const checks: ReadonlyArray<readonly [boolean, DisabledReason]> = [
      [g.scenario === 'readOnly' || !allowed(control), 'permission'],
      [g.scenario === 'none', 'noScenario'],
      [g.previewOpen, 'previewOpen'],
      [g.saveInFlight, 'saveInFlight'],
      ...extra,
    ];
    return checks.find(([hit]) => hit)?.[1] ?? null;
  };
  const rows: Row[] = [];
  if (kind === 'edge' && input.edge !== null) {
    const e = input.edge;
    const outside: readonly [boolean, DisabledReason] = [!e.inStudyArea, 'outsideStudyArea'];
    rows.push([
      'reverse',
      blocked('direction.reverse', [outside, [e.direction === 'TWO_WAY', 'twoWay']]),
    ]);
    rows.push([
      e.direction === 'TWO_WAY' ? 'makeOneWay' : 'makeTwoWay',
      blocked('direction.set', [outside]),
    ]);
  }
  if (kind === 'junction' && input.junction !== null) {
    const j = input.junction;
    const outside: readonly [boolean, DisabledReason] = [!j.inStudyArea, 'outsideStudyArea'];
    if (!j.signalized) {
      rows.push([
        j.baseSignalized ? 'restoreSignal' : 'addSignal',
        blocked('signal.add', [outside]),
      ]);
    } else if (!j.baseSignalized) {
      rows.push(['undoAddSignal', blocked('signal.remove', [outside])]);
    } else {
      rows.push([
        'editTiming',
        blocked('signal.setPhase', [outside, [j.programReset, 'signalReset']]),
      ]);
      rows.push([
        'removeSignal',
        blocked('signal.remove', [outside, [j.groupPhaseEdits, 'joinedSignal']]),
      ]);
    }
  }
  if (kind === 'stop' && input.stop !== null) {
    const route = input.stop.route;
    const held = route?.stopIds.filter((s) => s === id).length ?? 0;
    rows.push(['editStop', blocked('transit.edit', [])]);
    rows.push([
      'removeFromRoute',
      blocked('transit.edit', [
        [held === 0, 'notOnRoute'],
        [held > 0 && route !== null && !route.isDraft && route.stopIds.length <= 2, 'tooFewStops'],
      ]),
    ]);
  }
  if (kind === 'route') rows.push(['editLine', blocked('transit.edit', [])]);
  if (kind === 'zone') {
    rows.push([
      'editZone',
      !allowed('zones.name') ? 'permission' : !input.zonesLoaded ? 'zonesUnavailable' : null,
    ]);
    rows.push(['showTrips', input.demandLoaded ? null : 'demandUnavailable']);
  }
  if (kind === 'desireLine') {
    rows.push([
      'editLine',
      !allowed('od.cells') ? 'permission' : !input.demandLoaded ? 'demandUnavailable' : null,
    ]);
    rows.push(['showTrips', input.demandLoaded ? null : 'demandUnavailable']);
  }
  if (input.spin) rows.push(['askSpin', null]);
  if (kind === 'edge' || kind === 'junction' || kind === 'route') rows.push(['zoomTo', null]);
  return rows;
}
describe('Feature: 2d-editor context menu', () => {
  it('Property 60: the menu items and their disabled reasons match the reference model. Validates: Requirements 32.4, 32.5, 32.6', () => {
    fc.assert(
      fc.property(arbInput, (input) => {
        const actual = deriveMenuItems(input).items.map((i) => [i.id, i.reason] as const);
        expect(actual).toEqual(reference(input));
        for (const item of deriveMenuItems(input).items) {
          expect(item.enabled).toBe(item.reason === null);
        }
      }),
    );
  });
});
