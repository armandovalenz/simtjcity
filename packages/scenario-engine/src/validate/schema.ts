// Step 1: the PatchSet schema (10.1, 4.4, ED-5). Every field error becomes one
// VALIDATION_ERROR that names its operation by `opId` and target IDs, never by array index, so
// permuting the operations gives the same issues. Field errors from RF-01 (duplicate opId) and
// RF-02 (shared target key) are replaced by one issue per member operation.
import {
  OperationSchema,
  operationTargetKey,
  parseContract,
  type FieldError,
  type PatchSet,
} from '@simtj/contracts';
import { makeIssue, type ValidationIssue } from './issue.js';

export type SchemaStep =
  { ok: true; patchSet: PatchSet } | { ok: false; issues: ValidationIssue[] };

const OPERATION_POINTER = /^\/operations\/(\d+)(\/.*)?$/;
const TARGET_FIELDS = ['edgeId', 'junctionId', 'phaseId', 'routeId'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rawOperations(patchSet: unknown): readonly unknown[] {
  if (!isRecord(patchSet)) return [];
  const operations = patchSet['operations'];
  return Array.isArray(operations) ? (operations as unknown[]) : [];
}

function targetIdsOf(raw: unknown): string[] {
  if (!isRecord(raw)) return [];
  const ids: string[] = [];
  for (const field of TARGET_FIELDS) {
    const value = raw[field];
    if (typeof value === 'string') ids.push(value);
  }
  return ids;
}

function opIdOf(raw: unknown): string | undefined {
  if (!isRecord(raw)) return undefined;
  const opId = raw['opId'];
  return typeof opId === 'string' ? opId : undefined;
}

function isGroupField(error: FieldError): boolean {
  if (/^\/operations\/\d+\/opId$/.test(error.path)) return error.code === 'DUPLICATE';
  return /^\/operations\/\d+$/.test(error.path) && error.code === 'INVARIANT_VIOLATED';
}

/**
 * Reports every operation whose `opId` or Operation_Target_Key is shared with another
 * operation (ED-5). Operations that fail their own schema have no target key and are reported
 * by their own field errors.
 */
export function groupConflicts(operations: readonly unknown[]): ValidationIssue[] {
  const byOpId = new Map<string, number>();
  const byKey = new Map<string, number>();
  const parsed = operations.map((raw) => {
    const opId = opIdOf(raw);
    if (opId !== undefined) byOpId.set(opId, (byOpId.get(opId) ?? 0) + 1);
    const result = OperationSchema.safeParse(raw);
    if (!result.success) return undefined;
    const key = operationTargetKey(result.data);
    byKey.set(key, (byKey.get(key) ?? 0) + 1);
    return key;
  });
  const issues: ValidationIssue[] = [];
  operations.forEach((raw, position) => {
    const opId = opIdOf(raw);
    const affectedIds = targetIdsOf(raw);
    if (opId !== undefined && (byOpId.get(opId) ?? 0) > 1) {
      issues.push(
        makeIssue('VALIDATION_ERROR', 'This operation ID is shared with another operation.', {
          opId,
          affectedIds,
        }),
      );
    }
    const key = parsed[position];
    if (key !== undefined && (byKey.get(key) ?? 0) > 1) {
      issues.push(
        makeIssue(
          'VALIDATION_ERROR',
          'This operation targets the same element as another operation.',
          {
            opId,
            affectedIds,
          },
        ),
      );
    }
  });
  return issues;
}

/** The sub-path after `/operations/{j}`, which does not depend on operation order. */
function describe(error: FieldError, subPath: string | undefined): string {
  const where = subPath === undefined ? error.path : subPath.replace(/^\//, '');
  return where === '' ? error.message : `${where}: ${error.message}`;
}

export function schemaStep(patchSet: unknown): SchemaStep {
  const parsed = parseContract('PatchSet', patchSet);
  if (parsed.ok) return { ok: true, patchSet: parsed.value };

  const operations = rawOperations(patchSet);
  const issues: ValidationIssue[] = [];
  let grouped = false;
  for (const error of parsed.issues.fieldErrors) {
    if (isGroupField(error)) {
      grouped = true;
      continue;
    }
    const match = OPERATION_POINTER.exec(error.path);
    if (match === null) {
      issues.push(makeIssue('VALIDATION_ERROR', describe(error, undefined)));
      continue;
    }
    const raw = operations[Number(match[1])];
    issues.push(
      makeIssue('VALIDATION_ERROR', describe(error, match[2] ?? ''), {
        opId: opIdOf(raw),
        affectedIds: targetIdsOf(raw),
      }),
    );
  }
  if (grouped) issues.push(...groupConflicts(operations));
  return { ok: false, issues };
}
