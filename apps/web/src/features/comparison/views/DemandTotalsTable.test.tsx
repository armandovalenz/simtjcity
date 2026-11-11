import type { ComparisonResult } from '@simtj/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { incomparableDemandFixture, parsed } from '../testing/fixtures';
import { PROJECT_ID, renderComparison } from '../testing/harness';
import { ComparisonDetail } from './ComparisonDetail';
import { DemandTotalsTable } from './DemandTotalsTable';

/** The contracts fixture with one class absent from the candidate revision. */
function result(): ComparisonResult {
  const base = incomparableDemandFixture();
  const [a, b] = base.demandTotals ?? [];
  if (a === undefined || b === undefined) throw new Error('fixture has two demand entries');
  return parsed('ComparisonResult', {
    ...base,
    demandTotals: [
      a,
      { ...b, odTotalsByVehicleClass: { ...b.odTotalsByVehicleClass, trailer: 0 } },
    ],
  });
}

const show = (locale: 'en-US' | 'es-MX' = 'en-US') =>
  renderComparison(<DemandTotalsTable result={result()} />, {
    role: 'simtj-player',
    locale,
    path: `/projects/${PROJECT_ID}/comparisons/x`,
  });

describe('Feature: scenario-comparison', () => {
  describe('DemandTotalsTable (16.18 to 16.20)', () => {
    it('has a caption, column headers by demand revision, row headers by vehicle class and the stored totals', () => {
      show();
      const table = screen.getByRole('table', {
        name: 'Synthetic trips per vehicle class in each demand revision',
      });
      expect(
        within(table)
          .getByRole('columnheader', { name: /demand-rush01/u })
          .getAttribute('scope'),
      ).toBe('col');
      expect(
        within(table).getByRole('rowheader', { name: 'Passenger car' }).getAttribute('scope'),
      ).toBe('row');
      expect(within(table).getByText('500 trips')).toBeTruthy();
      expect(within(table).getByText('600 trips')).toBeTruthy();
      expect(within(table).getByText('Not in this demand revision')).toBeTruthy();
    });

    it('opens the demand revision Source with its IDs', async () => {
      const user = userEvent.setup();
      show();
      const [first] = screen.getAllByRole('button', { name: 'Source' });
      if (first === undefined) throw new Error('a Source control exists');
      await user.click(first);
      expect(screen.getByText('zones-zonario01')).toBeTruthy();
      expect(
        screen.getByText('projects/prj-tijuana/demand/demand-rush01/manifest.json'),
      ).toBeTruthy();
    });

    it('renders for a DEMAND comparison in the detail view, with the demand banner, in es-MX', () => {
      renderComparison(
        <ComparisonDetail projectId={PROJECT_ID} lineageReader={() => Promise.resolve(null)} />,
        {
          role: 'simtj-scenario-admin',
          locale: 'es-MX',
          path: `/projects/${PROJECT_ID}/comparisons/${result().comparisonId}`,
          routePath: '/projects/:projectId/comparisons/:comparisonId',
          state: { result: result() },
        },
      );
      expect(screen.getByText(/^Comparación de demanda: las dos corridas/u)).toBeTruthy();
      expect(screen.getByText('No está en esta revisión de demanda')).toBeTruthy();
    });

    it('renders nothing for a street-change comparison', () => {
      const street = parsed('ComparisonResult', {
        ...result(),
        comparisonKind: 'STREET_CHANGE',
        demandTotals: undefined,
      });
      renderComparison(<DemandTotalsTable result={street} />, {
        role: 'simtj-player',
        path: `/projects/${PROJECT_ID}/comparisons/x`,
      });
      expect(screen.queryByRole('table')).toBeNull();
    });
  });
});
