// Entry module test: the shell registry loads `features/comparison/index.tsx` and expects a default
// export (a component taking `FeatureEntryProps`). The Scenarios entry shows only the not-found text.
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { jsonResponse } from '../../shared/api/testing';
import ComparisonFeature, * as entry from './index';
import { PROJECT_ID, renderComparison } from './testing/harness';

describe('Feature: scenario-comparison', () => {
  describe('index.tsx (shell registry entry)', () => {
    it('exports the route component as default and nothing the registry could mistake for a controller', () => {
      expect(typeof ComparisonFeature).toBe('function');
      expect(Object.keys(entry)).toEqual(['default']);
    });

    it('mounted under the shell route /projects/:projectId/comparisons/* it shows the list', async () => {
      renderComparison(<ComparisonFeature projectId={PROJECT_ID} />, {
        role: 'simtj-player',
        path: `/projects/${PROJECT_ID}/comparisons`,
        routePath: '/projects/:projectId/comparisons/*',
        responder: () => jsonResponse(200, { items: [], nextToken: null }),
      });
      expect(await screen.findByRole('heading', { name: 'Comparisons' })).toBeTruthy();
    });

    it('entry "scenarios" shows the not-found text and no comparison view (SC-7)', () => {
      renderComparison(<ComparisonFeature projectId={PROJECT_ID} entry="scenarios" />, {
        role: 'simtj-scenario-runner',
        path: `/projects/${PROJECT_ID}/comparisons`,
        routePath: '/projects/:projectId/comparisons/*',
      });
      expect(screen.getByText('Page not found.')).toBeTruthy();
      expect(screen.queryByRole('heading')).toBeNull();
    });
  });
});
