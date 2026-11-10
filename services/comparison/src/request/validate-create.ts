// Pure validation of the `POST /comparisons` body (Requirements 1.2, 1.3, 1.4, 16.22).
import type { ComparisonKind } from '@simtj/contracts';
import {
  parseCreateComparisonRequest,
  type ComparisonFieldError,
  type CreateComparisonRequest,
} from '../contract-gaps.js';
import type { RunId } from '../ids.js';

export type CreateValidation =
  | {
      ok: true;
      request: CreateComparisonRequest;
      kind: ComparisonKind;
      sortedCandidateIds: RunId[];
    }
  | { ok: false; fieldErrors: ComparisonFieldError[] };

/** UTF-16 code unit order, the default `Array.prototype.sort` comparison on strings. */
export function sortUtf16(ids: readonly string[]): string[] {
  return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function validateCreateRequest(body: unknown): CreateValidation {
  const parsed = parseCreateComparisonRequest(body);
  if (!parsed.ok) return { ok: false, fieldErrors: parsed.errors };
  const request = parsed.value;
  // Duplicates are reported at the index the user sent, in request order.
  const dupes: ComparisonFieldError[] = [];
  const seen = new Set<string>([request.baselineRunId]);
  request.comparisonRunIds.forEach((id, k) => {
    if (seen.has(id)) {
      dupes.push({
        path: `/comparisonRunIds/${String(k)}`,
        code: 'DUPLICATE',
        message: 'Each run may appear only once.',
      });
    }
    seen.add(id);
  });
  if (dupes.length > 0) return { ok: false, fieldErrors: dupes };
  return {
    ok: true,
    request,
    kind: request.comparisonKind ?? 'STREET_CHANGE',
    sortedCandidateIds: sortUtf16(request.comparisonRunIds),
  };
}
