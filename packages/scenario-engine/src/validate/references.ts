// Step 2: resolve operation targets against the Network_Id_Index (10.2). A revision mismatch is
// reported alone, because every ID is scoped to a revision and nothing else can be judged.
import { checkPatchSetReferences, type PatchSet, type ReferenceError } from '@simtj/contracts';
import type { NetworkContext } from '../network-context.js';
import { makeIssue, type ValidationIssue } from './issue.js';

export interface ReferenceStep {
  /** Set when the patch set targets another network revision; the only issue then. */
  readonly mismatch: ValidationIssue | undefined;
  readonly unresolved: ReadonlyArray<Extract<ReferenceError, { code: 'UNKNOWN_REFERENCE' }>>;
}

export function referenceStep(patchSet: PatchSet, ctx: NetworkContext): ReferenceStep {
  const errors = checkPatchSetReferences(patchSet, ctx.index);
  const unresolved: Array<Extract<ReferenceError, { code: 'UNKNOWN_REFERENCE' }>> = [];
  for (const error of errors) {
    if (error.code === 'NETWORK_REVISION_MISMATCH') {
      return {
        mismatch: makeIssue(
          'NETWORK_REVISION_MISMATCH',
          `The patch set targets network revision ${error.actual}, but the loaded network is ${error.expected}.`,
        ),
        unresolved: [],
      };
    }
    unresolved.push(error);
  }
  return { mismatch: undefined, unresolved };
}
