// applyEdit: one user edit applied to the Working_Patch_Set (2.1 to 2.5, 3.2, 3.3, 3.5, 4.1 to
// 4.7). The result is always normalized: one operation per Operation_Target_Key, no operation
// whose effect equals the base, operations sorted. A replaced operation keeps its `opId`, so
// "Show on map" links and announcements stay stable.
import {
  MAX_OPERATIONS_PER_PATCH_SET,
  MAX_SIGNAL_PHASE_SECONDS,
  MIN_SIGNAL_PHASE_SECONDS,
  MAX_HEADWAY_MINUTES,
  operationTargetKey,
  type Operation,
  type PatchSet,
} from '@simtj/contracts';
import { applyPatchSet } from './effective-network.js';
import type { OpIdSource } from './ids.js';
import type { Direction, NetworkContext, TransitRouteDef } from './network-context.js';
import { normalizePatchSet, serializePatchSet } from './serialize.js';

export type EditAction =
  | { kind: 'setDirection'; edgeId: string; direction: Direction }
  | { kind: 'reverseDirection'; edgeId: string }
  | { kind: 'setSignalPhase'; junctionId: string; phaseId: string; durationSeconds: number }
  | { kind: 'upsertRoute'; route: TransitRouteDef }
  | { kind: 'removeRoute'; routeId: string };

export type EditRejection =
  | 'NOT_CANONICAL'
  | 'TWO_WAY_NOT_REVERSIBLE'
  | 'DURATION_OUT_OF_RANGE'
  | 'TOO_FEW_STOPS'
  | 'DUPLICATE_STOP'
  | 'HEADWAY_OUT_OF_RANGE'
  | 'UNKNOWN_TARGET'
  | 'TOO_MANY_OPERATIONS';

export type EditResult =
  { ok: true; patchSet: PatchSet; changed: boolean } | { ok: false; reason: EditRejection };

type Reject = { ok: false; reason: EditRejection };

const reject = (reason: EditRejection): Reject => ({ ok: false, reason });

/** The operations after replacing (or removing) the one that owns `key`. */
function withOperation(
  current: PatchSet,
  key: string,
  replacement: ((existing: Operation | undefined) => Operation) | null,
): Operation[] | Reject {
  const existing = current.operations.find((operation) => operationTargetKey(operation) === key);
  const others = current.operations.filter((operation) => operationTargetKey(operation) !== key);
  if (replacement === null) return others;
  if (existing === undefined && others.length >= MAX_OPERATIONS_PER_PATCH_SET) {
    return reject('TOO_MANY_OPERATIONS');
  }
  return [...others, replacement(existing)];
}

function finish(current: PatchSet, operations: Operation[] | Reject): EditResult {
  if (!Array.isArray(operations)) return operations;
  const next = normalizePatchSet({ ...current, operations });
  return {
    ok: true,
    patchSet: next,
    changed: serializePatchSet(next) !== serializePatchSet(current),
  };
}

const edgeKey = (edgeId: string): string =>
  operationTargetKey({ opId: 'op-k', type: 'REVERSE_DIRECTION', edgeId });
const routeKey = (routeId: string): string =>
  operationTargetKey({ opId: 'op-k', type: 'REMOVE_TRANSIT_ROUTE', routeId });
const signalKey = (junctionId: string, phaseId: string): string =>
  operationTargetKey({
    opId: 'op-k',
    type: 'SET_SIGNAL_PHASE',
    junctionId,
    phaseId,
    durationSeconds: 1,
  });

function setDirection(
  ctx: NetworkContext,
  current: PatchSet,
  edgeId: string,
  direction: Direction,
  ids: OpIdSource,
): EditResult {
  const info = ctx.edges.get(edgeId);
  if (info === undefined) return reject('UNKNOWN_TARGET');
  if (info.canonicalEdgeId !== info.edgeId) return reject('NOT_CANONICAL');
  const key = edgeKey(edgeId);
  if (direction === info.baseDirection) return finish(current, withOperation(current, key, null));
  return finish(
    current,
    withOperation(current, key, (existing) => ({
      opId: existing?.opId ?? ids.next(),
      type: 'SET_EDGE_DIRECTION',
      edgeId,
      direction,
    })),
  );
}

function reverseDirection(
  ctx: NetworkContext,
  current: PatchSet,
  edgeId: string,
  ids: OpIdSource,
): EditResult {
  const info = ctx.edges.get(edgeId);
  if (info === undefined) return reject('UNKNOWN_TARGET');
  if (info.canonicalEdgeId !== info.edgeId) return reject('NOT_CANONICAL');
  const effective = applyPatchSet(ctx, current).direction.get(edgeId) ?? info.baseDirection;
  if (effective === 'TWO_WAY') return reject('TWO_WAY_NOT_REVERSIBLE');
  const target: Direction = effective === 'ONE_WAY_FORWARD' ? 'ONE_WAY_REVERSE' : 'ONE_WAY_FORWARD';
  const key = edgeKey(edgeId);
  if (target === info.baseDirection) return finish(current, withOperation(current, key, null));
  return finish(
    current,
    withOperation(current, key, (existing): Operation => {
      const opId = existing?.opId ?? ids.next();
      return info.baseDirection === 'ONE_WAY_FORWARD'
        ? { opId, type: 'REVERSE_DIRECTION', edgeId }
        : { opId, type: 'SET_EDGE_DIRECTION', edgeId, direction: target };
    }),
  );
}

function setSignalPhase(
  ctx: NetworkContext,
  current: PatchSet,
  action: Extract<EditAction, { kind: 'setSignalPhase' }>,
  ids: OpIdSource,
): EditResult {
  const { junctionId, phaseId, durationSeconds } = action;
  const junction = ctx.junctions.get(junctionId);
  const phase = junction?.phases.find((candidate) => candidate.phaseId === phaseId);
  if (junction === undefined || !junction.signalized || phase === undefined) {
    return reject('UNKNOWN_TARGET');
  }
  if (
    !Number.isInteger(durationSeconds) ||
    durationSeconds < MIN_SIGNAL_PHASE_SECONDS ||
    durationSeconds > MAX_SIGNAL_PHASE_SECONDS
  ) {
    return reject('DURATION_OUT_OF_RANGE');
  }
  const key = signalKey(junctionId, phaseId);
  if (durationSeconds === phase.durationSeconds) {
    return finish(current, withOperation(current, key, null));
  }
  return finish(
    current,
    withOperation(current, key, (existing) => ({
      opId: existing?.opId ?? ids.next(),
      type: 'SET_SIGNAL_PHASE',
      junctionId,
      phaseId,
      durationSeconds,
    })),
  );
}

function sameRoute(a: TransitRouteDef, b: TransitRouteDef): boolean {
  return (
    a.name === b.name &&
    a.headwayMinutes === b.headwayMinutes &&
    a.stopIds.length === b.stopIds.length &&
    a.stopIds.every((stopId, i) => stopId === b.stopIds[i])
  );
}

function upsertRoute(
  ctx: NetworkContext,
  current: PatchSet,
  route: TransitRouteDef,
  ids: OpIdSource,
): EditResult {
  if (route.stopIds.length < 2) return reject('TOO_FEW_STOPS');
  if (new Set(route.stopIds).size !== route.stopIds.length) return reject('DUPLICATE_STOP');
  if (
    !Number.isInteger(route.headwayMinutes) ||
    route.headwayMinutes < 1 ||
    route.headwayMinutes > MAX_HEADWAY_MINUTES
  ) {
    return reject('HEADWAY_OUT_OF_RANGE');
  }
  if (route.stopIds.some((stopId) => !ctx.stops.has(stopId))) return reject('UNKNOWN_TARGET');
  const key = routeKey(route.routeId);
  const base = ctx.baseTransitRoutes.get(route.routeId);
  if (base !== undefined && sameRoute(base, route)) {
    return finish(current, withOperation(current, key, null));
  }
  return finish(
    current,
    withOperation(current, key, (existing) => ({
      opId: existing?.opId ?? ids.next(),
      type: 'UPSERT_TRANSIT_ROUTE',
      routeId: route.routeId,
      ...(route.name === undefined ? {} : { name: route.name }),
      mode: 'BUS',
      stopIds: [...route.stopIds],
      headwayMinutes: route.headwayMinutes,
    })),
  );
}

function removeRoute(
  ctx: NetworkContext,
  current: PatchSet,
  routeId: string,
  ids: OpIdSource,
): EditResult {
  const key = routeKey(routeId);
  if (ctx.baseTransitRoutes.has(routeId)) {
    return finish(
      current,
      withOperation(current, key, (existing) => ({
        opId: existing?.opId ?? ids.next(),
        type: 'REMOVE_TRANSIT_ROUTE',
        routeId,
      })),
    );
  }
  const existing = current.operations.find((operation) => operationTargetKey(operation) === key);
  if (existing?.type !== 'UPSERT_TRANSIT_ROUTE') return reject('UNKNOWN_TARGET');
  return finish(current, withOperation(current, key, null));
}

/** Applies one edit. Rejections change nothing; the caller keeps its current patch set. */
export function applyEdit(
  ctx: NetworkContext,
  current: PatchSet,
  action: EditAction,
  ids: OpIdSource,
): EditResult {
  switch (action.kind) {
    case 'setDirection':
      return setDirection(ctx, current, action.edgeId, action.direction, ids);
    case 'reverseDirection':
      return reverseDirection(ctx, current, action.edgeId, ids);
    case 'setSignalPhase':
      return setSignalPhase(ctx, current, action, ids);
    case 'upsertRoute':
      return upsertRoute(ctx, current, action.route, ids);
    case 'removeRoute':
      return removeRoute(ctx, current, action.routeId, ids);
    default: {
      action satisfies never;
      return reject('UNKNOWN_TARGET');
    }
  }
}
