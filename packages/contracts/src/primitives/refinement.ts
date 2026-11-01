// Shared shape of refinement (RF-nn) issues. A refinement emits a Zod `custom`
// issue whose `params` carry the field code and, where the register names one,
// the top-level code. The validation adapter reads these params.

import type { z } from 'zod';

export interface RefinementIssueParams {
  /** `fieldErrors[].code` for this issue, for example `INVARIANT_VIOLATED` or `NOT_A_BOX`. */
  readonly fieldCode: string;
  /** Top-level `ErrorEnvelope.code`, when the refinement sets one (for example `CONFLICTING_OPERATIONS`). */
  readonly topCode?: string;
}

/** Adds one refinement issue at `path`, relative to the refined schema. */
export function addRefinementIssue(
  ctx: z.RefinementCtx,
  path: readonly (string | number)[],
  params: RefinementIssueParams,
  message: string,
): void {
  ctx.addIssue({ code: 'custom', path: [...path], params: { ...params }, message });
}
