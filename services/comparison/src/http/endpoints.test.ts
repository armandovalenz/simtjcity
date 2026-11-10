import { describe, expect, it } from 'vitest';
import { COMPARISON_ENDPOINT_PERMISSIONS } from './endpoints.js';

describe('COMPARISON_ENDPOINT_PERMISSIONS', () => {
  it('maps the three routes and has no write verb other than POST /comparisons', () => {
    expect(COMPARISON_ENDPOINT_PERMISSIONS).toEqual({
      'POST /comparisons': 'comparison.create',
      'GET /comparisons/{comparisonId}': 'comparison.view',
      'GET /projects/{projectId}/comparisons': 'comparison.view',
    });
    expect(
      Object.keys(COMPARISON_ENDPOINT_PERMISSIONS).filter((k) => /^(PUT|PATCH|DELETE)/.test(k)),
    ).toEqual([]);
  });
});
