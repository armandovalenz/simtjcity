// Step 3: target rules (10.2, 10.3, 10.10, 10.11, ED-1, ED-6, ED-18). Unresolved references
// become UNKNOWN_REFERENCE, except a signal operation on a junction that exists without a signal
// program, which is INVALID_OPERATION_TARGET. Conflicts are target-stage errors, so the
// semantic steps are skipped when any issue exists here (10.12).
import type { Operation, PatchSet } from '@simtj/contracts';
import { directionAfter } from '../effective-network.js';
import type { EdgeInfo, NetworkContext } from '../network-context.js';
import { makeIssue, type ValidationIssue } from './issue.js';
import type { ReferenceStep } from './references.js';

type DirectionOperation = Extract<Operation, { type: 'REVERSE_DIRECTION' | 'SET_EDGE_DIRECTION' }>;
type SignalOperation = Extract<Operation, { type: 'SET_SIGNAL_PHASE' }>;

function isDirectionOperation(operation: Operation): operation is DirectionOperation {
  return operation.type === 'REVERSE_DIRECTION' || operation.type === 'SET_EDGE_DIRECTION';
}

function isSignalOperation(operation: Operation): operation is SignalOperation {
  return operation.type === 'SET_SIGNAL_PHASE';
}

/** The target problem of a direction operation on a resolved edge, if any (10.3, 10.10, ED-1). */
function directionTargetIssue(
  operation: DirectionOperation,
  info: EdgeInfo,
  ctx: NetworkContext,
): ValidationIssue | undefined {
  const edgeId = operation.edgeId;
  if (info.canonicalEdgeId !== info.edgeId) {
    return makeIssue(
      'INVALID_OPERATION_TARGET',
      `Edge ${edgeId} is the reverse twin of ${info.canonicalEdgeId}; direction operations target the canonical edge.`,
      { opId: operation.opId, affectedIds: [edgeId] },
    );
  }
  if (operation.type === 'REVERSE_DIRECTION' && info.baseDirection === 'TWO_WAY') {
    return makeIssue(
      'INVALID_OPERATION_TARGET',
      `Edge ${edgeId} is two-way in the base network and cannot be reversed.`,
      { opId: operation.opId, affectedIds: [edgeId] },
    );
  }
  if (
    operation.type === 'SET_EDGE_DIRECTION' &&
    operation.direction === 'TWO_WAY' &&
    info.twinEdgeId === null
  ) {
    const decoy = `-${edgeId}`;
    if (ctx.edges.has(decoy)) {
      return makeIssue(
        'INVALID_OPERATION_TARGET',
        `Edge ${edgeId} cannot be set to two-way because edge ${decoy} exists and is not its twin.`,
        { opId: operation.opId, affectedIds: [edgeId, decoy] },
      );
    }
  }
  return undefined;
}

/** A direction operation changes canonical edge E when its result differs from the base. */
function changesEdge(operation: DirectionOperation, info: EdgeInfo): boolean {
  if (operation.type === 'REVERSE_DIRECTION') return true;
  return directionAfter(info, operation) !== info.baseDirection;
}

export function targetStep(
  patchSet: PatchSet,
  ctx: NetworkContext,
  references: ReferenceStep,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const operationsById = new Map(
    patchSet.operations.map((operation) => [operation.opId, operation]),
  );
  const badOpIds = new Set<string>();

  for (const error of references.unresolved) {
    badOpIds.add(error.opId);
    const operation = operationsById.get(error.opId);
    const junction = ctx.junctions.get(error.unresolvedId);
    if (
      operation?.type === 'SET_SIGNAL_PHASE' &&
      error.path.endsWith('/junctionId') &&
      junction !== undefined &&
      !junction.signalized
    ) {
      issues.push(
        makeIssue(
          'INVALID_OPERATION_TARGET',
          `Junction ${error.unresolvedId} has no traffic signal.`,
          { opId: error.opId, affectedIds: [error.unresolvedId] },
        ),
      );
    } else {
      issues.push(
        makeIssue(
          'UNKNOWN_REFERENCE',
          `${error.unresolvedId} does not exist in this network revision.`,
          {
            opId: error.opId,
            affectedIds: [error.unresolvedId],
          },
        ),
      );
    }
  }

  const validDirection: Array<{ operation: DirectionOperation; info: EdgeInfo }> = [];
  for (const operation of patchSet.operations) {
    if (!isDirectionOperation(operation) || badOpIds.has(operation.opId)) continue;
    const info = ctx.edges.get(operation.edgeId);
    if (info === undefined) continue;
    const problem = directionTargetIssue(operation, info, ctx);
    if (problem === undefined) validDirection.push({ operation, info });
    else {
      badOpIds.add(operation.opId);
      issues.push(problem);
    }
  }

  // ED-18: a signal edit at either end of an edge a direction operation changes.
  const changed = validDirection.filter(({ operation, info }) => changesEdge(operation, info));
  for (const operation of patchSet.operations) {
    if (!isSignalOperation(operation) || badOpIds.has(operation.opId)) continue;
    for (const { operation: direction, info } of changed) {
      if (
        info.fromJunctionId !== operation.junctionId &&
        info.toJunctionId !== operation.junctionId
      ) {
        continue;
      }
      issues.push(
        makeIssue(
          'CONFLICTING_OPERATIONS',
          `Signal operation ${operation.opId} at junction ${operation.junctionId} conflicts with direction operation ${direction.opId} on edge ${info.edgeId}.`,
          {
            opId: operation.opId,
            relatedOpIds: [direction.opId],
            affectedIds: [operation.junctionId, info.edgeId],
          },
        ),
      );
    }
  }
  return issues;
}
