// Edit generators (2d-editor 4.3): patch sets, edit actions and edit sequences for a given
// Network_Context. Valid actions are the bulk; `arbInvalidEditFor` yields actions with the
// rejection they must get (Property 2).
import { CURRENT_SCHEMA_VERSION, type PatchSet } from '@simtj/contracts';
import fc from 'fast-check';
import { applyEdit, type EditAction, type EditRejection } from '../edits.js';
import type { OpIdSource } from '../ids.js';
import type { Direction, NetworkContext, TransitRouteDef } from '../network-context.js';

const DIRECTIONS: readonly Direction[] = ['ONE_WAY_FORWARD', 'ONE_WAY_REVERSE', 'TWO_WAY'];
const ROUTE_SUFFIX = /^[a-z0-9]{8}$/;

export function emptyPatchSetFor(ctx: NetworkContext): PatchSet {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
    baseNetworkRevisionId: ctx.networkRevisionId,
    operations: [],
  };
}

/** Deterministic operation IDs for tests: `op-n1`, `op-n2`, ... (`prefix` replaces the `n`). */
export function counterOpIds(prefix = 'n'): OpIdSource {
  let next = 0;
  return {
    next: () => {
      next += 1;
      return `op-${prefix}${String(next)}`;
    },
  };
}

function oneOfOrNever<T>(values: readonly T[]): fc.Arbitrary<T>[] {
  return values.length === 0 ? [] : [fc.constantFrom(...values)];
}

const canonicalEdgeIds = (ctx: NetworkContext): string[] =>
  [...ctx.edges.values()].filter((e) => e.canonicalEdgeId === e.edgeId).map((e) => e.edgeId);
const twinSideEdgeIds = (ctx: NetworkContext): string[] =>
  [...ctx.edges.values()].filter((e) => e.canonicalEdgeId !== e.edgeId).map((e) => e.edgeId);
const signalPhases = (ctx: NetworkContext): Array<{ junctionId: string; phaseId: string }> =>
  [...ctx.junctions.values()].flatMap((j) =>
    j.signalized ? j.phases.map((p) => ({ junctionId: j.junctionId, phaseId: p.phaseId })) : [],
  );

const newRouteIdArbitrary = (ctx: NetworkContext): fc.Arbitrary<string> =>
  fc
    .stringMatching(ROUTE_SUFFIX)
    .map((suffix) => `route-${suffix}`)
    .filter((id) => !ctx.baseTransitRoutes.has(id));

function validRouteArbitrary(ctx: NetworkContext): fc.Arbitrary<TransitRouteDef>[] {
  const stopIds = [...ctx.stops.keys()];
  if (stopIds.length < 2) return [];
  const body = fc.record({
    stopIds: fc.uniqueArray(fc.constantFrom(...stopIds), {
      minLength: 2,
      maxLength: Math.min(5, stopIds.length),
    }),
    headwayMinutes: fc.integer({ min: 1, max: 120 }),
    name: fc.option(fc.constantFrom('Ruta A', 'Ruta B'), { nil: undefined }),
  });
  const routeIdArbitraries: fc.Arbitrary<string>[] = [newRouteIdArbitrary(ctx)];
  const baseIds = [...ctx.baseTransitRoutes.keys()];
  if (baseIds.length > 0) routeIdArbitraries.push(fc.constantFrom(...baseIds));
  return [
    fc.tuple(fc.oneof(...routeIdArbitraries), body).map(([routeId, rest]) => ({
      routeId,
      stopIds: rest.stopIds,
      headwayMinutes: rest.headwayMinutes,
      ...(rest.name === undefined ? {} : { name: rest.name }),
    })),
  ];
}

/** Mostly valid edit actions, including `reverseDirection` on twin pairs and lone edges. */
export function arbEditActionFor(ctx: NetworkContext): fc.Arbitrary<EditAction> {
  const arbitraries: fc.Arbitrary<EditAction>[] = [];
  const canonical = canonicalEdgeIds(ctx);
  if (canonical.length > 0) {
    arbitraries.push(
      fc.record({
        kind: fc.constant('setDirection' as const),
        edgeId: fc.constantFrom(...canonical),
        direction: fc.constantFrom(...DIRECTIONS),
      }),
      fc.record({
        kind: fc.constant('reverseDirection' as const),
        edgeId: fc.constantFrom(...canonical),
      }),
      fc.record({
        kind: fc.constant('reverseDirection' as const),
        edgeId: fc.constantFrom(...canonical),
      }),
    );
  }
  const phases = signalPhases(ctx);
  if (phases.length > 0) {
    arbitraries.push(
      fc
        .record({
          kind: fc.constant('setSignalPhase' as const),
          target: fc.constantFrom(...phases),
          durationSeconds: fc.integer({ min: 1, max: 300 }),
        })
        .map(({ kind, target, durationSeconds }) => ({ kind, ...target, durationSeconds })),
    );
  }
  const junctionIds = [...ctx.junctions.keys()];
  if (junctionIds.length > 0) {
    // Add and remove both target any junction: on a base signal a remove is valid, on a base
    // unsignalized junction an add is valid, and the opposite pairing cancels or is rejected.
    arbitraries.push(
      fc.record({
        kind: fc.constantFrom('addSignal' as const, 'removeSignal' as const),
        junctionId: fc.constantFrom(...junctionIds),
      }),
    );
  }
  for (const route of validRouteArbitrary(ctx)) {
    arbitraries.push(route.map((value) => ({ kind: 'upsertRoute' as const, route: value })));
  }
  const removable = [...ctx.baseTransitRoutes.keys()];
  if (removable.length > 0) {
    arbitraries.push(
      fc.record({
        kind: fc.constant('removeRoute' as const),
        routeId: fc.constantFrom(...removable),
      }),
    );
  }
  if (arbitraries.length === 0) {
    arbitraries.push(
      fc.constant({
        kind: 'setDirection' as const,
        edgeId: 'no-such-edge',
        direction: 'TWO_WAY' as const,
      }),
    );
  }
  return fc.oneof(...arbitraries);
}

export interface InvalidEdit {
  action: EditAction;
  reason: EditRejection;
}

/** Edit actions that `applyEdit` must reject, with the documented rejection (Property 2). */
export function arbInvalidEditFor(ctx: NetworkContext): fc.Arbitrary<InvalidEdit> {
  const cases: fc.Arbitrary<InvalidEdit>[] = [
    fc.constantFrom<InvalidEdit>(
      {
        action: { kind: 'setDirection', edgeId: 'no-such-edge', direction: 'TWO_WAY' },
        reason: 'UNKNOWN_TARGET',
      },
      { action: { kind: 'reverseDirection', edgeId: 'no-such-edge' }, reason: 'UNKNOWN_TARGET' },
      { action: { kind: 'removeRoute', routeId: 'route-nosuch00' }, reason: 'UNKNOWN_TARGET' },
      {
        action: {
          kind: 'setSignalPhase',
          junctionId: 'no-such-junction',
          phaseId: 'phase-0',
          durationSeconds: 10,
        },
        reason: 'UNKNOWN_TARGET',
      },
    ),
  ];
  const signalized = [...ctx.junctions.values()].filter((j) => j.signalized);
  const unsignalized = [...ctx.junctions.values()].filter((j) => !j.signalized);
  cases.push(
    fc.constant<InvalidEdit>({
      action: { kind: 'addSignal', junctionId: 'no-such-junction' },
      reason: 'UNKNOWN_TARGET',
    }),
    fc.constant<InvalidEdit>({
      action: { kind: 'removeSignal', junctionId: 'no-such-junction' },
      reason: 'UNKNOWN_TARGET',
    }),
  );
  // From an empty patch set (Property 2): a pending operation could cancel instead of reject.
  if (signalized.length > 0) {
    cases.push(
      fc.constantFrom(...signalized).map<InvalidEdit>((j) => ({
        action: { kind: 'addSignal', junctionId: j.junctionId },
        reason: 'ALREADY_SIGNALIZED',
      })),
    );
  }
  if (unsignalized.length > 0) {
    cases.push(
      fc.constantFrom(...unsignalized).map<InvalidEdit>((j) => ({
        action: { kind: 'removeSignal', junctionId: j.junctionId },
        reason: 'NO_SIGNAL',
      })),
    );
  }
  const twins = twinSideEdgeIds(ctx);
  if (twins.length > 0) {
    cases.push(
      fc.constantFrom(...twins).chain((edgeId) =>
        fc.constantFrom<InvalidEdit>(
          { action: { kind: 'reverseDirection', edgeId }, reason: 'NOT_CANONICAL' },
          {
            action: { kind: 'setDirection', edgeId, direction: 'ONE_WAY_FORWARD' },
            reason: 'NOT_CANONICAL',
          },
        ),
      ),
    );
  }
  const twoWay = [...ctx.edges.values()]
    .filter((e) => e.canonicalEdgeId === e.edgeId && e.baseDirection === 'TWO_WAY')
    .map((e) => e.edgeId);
  cases.push(
    ...oneOfOrNever(twoWay).map((edgeId) =>
      edgeId.map<InvalidEdit>((id) => ({
        action: { kind: 'reverseDirection', edgeId: id },
        reason: 'TWO_WAY_NOT_REVERSIBLE',
      })),
    ),
  );
  const phases = signalPhases(ctx);
  if (phases.length > 0) {
    cases.push(
      fc
        .tuple(
          fc.constantFrom(...phases),
          fc.oneof(
            fc.integer({ min: -50, max: 0 }),
            fc.integer({ min: 301, max: 1000 }),
            fc.double({ min: 1.1, max: 299.9, noNaN: true }).filter((n) => !Number.isInteger(n)),
          ),
        )
        .map<InvalidEdit>(([target, durationSeconds]) => ({
          action: { kind: 'setSignalPhase', ...target, durationSeconds },
          reason: 'DURATION_OUT_OF_RANGE',
        })),
    );
  }
  const stopIds = [...ctx.stops.keys()];
  if (stopIds.length > 0) {
    const stop = fc.constantFrom(...stopIds);
    cases.push(
      stop.map<InvalidEdit>((stopId) => ({
        action: {
          kind: 'upsertRoute',
          route: { routeId: 'route-fewstops', stopIds: [stopId], headwayMinutes: 10 },
        },
        reason: 'TOO_FEW_STOPS',
      })),
      stop.map<InvalidEdit>((stopId) => ({
        action: {
          kind: 'upsertRoute',
          route: { routeId: 'route-dupstops', stopIds: [stopId, stopId], headwayMinutes: 10 },
        },
        reason: 'DUPLICATE_STOP',
      })),
    );
  }
  if (stopIds.length >= 2) {
    cases.push(
      fc
        .tuple(
          fc.uniqueArray(fc.constantFrom(...stopIds), { minLength: 2, maxLength: 2 }),
          fc.oneof(fc.integer({ min: -20, max: 0 }), fc.integer({ min: 121, max: 500 })),
        )
        .map<InvalidEdit>(([stops, headwayMinutes]) => ({
          action: {
            kind: 'upsertRoute',
            route: { routeId: 'route-badheadw', stopIds: stops, headwayMinutes },
          },
          reason: 'HEADWAY_OUT_OF_RANGE',
        })),
      fc.constant<InvalidEdit>({
        action: {
          kind: 'upsertRoute',
          route: {
            routeId: 'route-ghoststp',
            stopIds: [stopIds[0] ?? '', 'no-such-stop'],
            headwayMinutes: 10,
          },
        },
        reason: 'UNKNOWN_TARGET',
      }),
    );
  }
  return fc.oneof(...cases);
}

/** A short sequence of edit actions. */
export function arbEditSequence(ctx: NetworkContext): fc.Arbitrary<EditAction[]> {
  return fc.array(arbEditActionFor(ctx), { maxLength: 15 });
}

/** Applies a sequence, skipping rejected actions, and returns the final patch set. */
export function applySequence(ctx: NetworkContext, actions: readonly EditAction[]): PatchSet {
  const ids = counterOpIds();
  let current = emptyPatchSetFor(ctx);
  for (const action of actions) {
    const result = applyEdit(ctx, current, action, ids);
    if (result.ok) current = result.patchSet;
  }
  return current;
}

/** Patch sets that the editor itself can produce on `ctx` (normalized and schema-valid). */
export function arbPatchSetFor(ctx: NetworkContext): fc.Arbitrary<PatchSet> {
  return arbEditSequence(ctx).map((actions) => applySequence(ctx, actions));
}
