// Final ordering and capping of a Validation_Result (10.5, 10.6, 10.7, 12.5). Sorting happens
// before the cap, so the kept issues do not depend on operation order.
import { MAX_FIELD_ERRORS } from '@simtj/contracts';
import type { ValidationIssue, ValidationResult } from './issue.js';

const SEPARATOR = '\u0000';

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** By `code`, then `opId` (absent first), then `affectedIds` joined with U+0000, then `message`. */
export function compareIssues(a: ValidationIssue, b: ValidationIssue): number {
  const byCode = compareStrings(a.code, b.code);
  if (byCode !== 0) return byCode;
  if (a.opId !== b.opId) {
    if (a.opId === undefined) return -1;
    if (b.opId === undefined) return 1;
    const byOp = compareStrings(a.opId, b.opId);
    if (byOp !== 0) return byOp;
  }
  return (
    compareStrings(a.affectedIds.join(SEPARATOR), b.affectedIds.join(SEPARATOR)) ||
    compareStrings(a.message, b.message)
  );
}

/** Sorts, keeps the first MAX_FIELD_ERRORS and derives `valid` from the uncapped list. */
export function finalizeIssues(issues: readonly ValidationIssue[]): ValidationResult {
  const sorted = [...issues].sort(compareIssues);
  return {
    valid: !sorted.some((issue) => issue.severity === 'ERROR'),
    issues: sorted.slice(0, MAX_FIELD_ERRORS),
    truncated: sorted.length > MAX_FIELD_ERRORS,
  };
}
