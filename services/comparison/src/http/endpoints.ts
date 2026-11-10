// The permission each comparison endpoint requires (Requirement 15.4). The single
// exported map; the access tests import it.
import type { Permission } from '@simtj/contracts';

export type ComparisonEndpoint =
  'POST /comparisons' | 'GET /comparisons/{comparisonId}' | 'GET /projects/{projectId}/comparisons';

export const COMPARISON_ENDPOINT_PERMISSIONS: Readonly<Record<ComparisonEndpoint, Permission>> =
  Object.freeze({
    'POST /comparisons': 'comparison.create',
    'GET /comparisons/{comparisonId}': 'comparison.view',
    'GET /projects/{projectId}/comparisons': 'comparison.view',
  });
