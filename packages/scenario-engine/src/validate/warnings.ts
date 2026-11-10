// Step 8: one TRIPS_MAY_REROUTE warning per direction operation (12.1).
import type { PatchSet } from '@simtj/contracts';
import { makeIssue, type ValidationIssue } from './issue.js';

export function warningIssues(patchSet: PatchSet): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const operation of patchSet.operations) {
    if (operation.type !== 'REVERSE_DIRECTION' && operation.type !== 'SET_EDGE_DIRECTION') continue;
    issues.push(
      makeIssue(
        'TRIPS_MAY_REROUTE',
        `Changing the direction of edge ${operation.edgeId} may reroute trips that used it.`,
        { opId: operation.opId, affectedIds: [operation.edgeId] },
      ),
    );
  }
  return issues;
}
