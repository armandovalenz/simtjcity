// Gate G4, web side (task 18.2). The fake `fetch` serves the response files the service G4 test
// asserts byte-equal (`services/comparison/fixtures/responses/`). The comparable result shows the
// Comparison_Table with deltas and Source controls; the incomparable one shows "Not compared",
// names the mismatch and renders no table, delta or metric value. These responses come from
// LABELED FAKE runs on the Zona Rio fixture area, not from a SUMO execution.
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { jsonResponse } from '../../shared/api/testing';
import { readJson } from './testing/fixtures';
import { PROJECT_ID, renderComparison } from './testing/harness';
import { ComparisonRoutes } from './views/ComparisonRoutes';

const RESPONSES = ['services', 'comparison', 'fixtures', 'responses'] as const;
const comparable = readJson(...RESPONSES, 'comparable-201.json') as { comparisonId: string };
const incomparable = readJson(...RESPONSES, 'incomparable-seed-201.json') as {
  comparisonId: string;
};

function open(body: { comparisonId: string }, locale: 'en-US' | 'es-MX' = 'en-US') {
  return renderComparison(<ComparisonRoutes projectId={PROJECT_ID} runSource={null} />, {
    role: 'simtj-scenario-runner',
    locale,
    path: `/projects/${PROJECT_ID}/comparisons/${body.comparisonId}`,
    routePath: '/projects/:projectId/comparisons/*',
    labelBar: true,
    responder: (call) =>
      new URL(call.url).pathname === `/comparisons/${body.comparisonId}`
        ? jsonResponse(200, body)
        : jsonResponse(404, {
            code: 'NOT_FOUND',
            message: 'x',
            correlationId: 'c',
            retryable: false,
          }),
  });
}

describe('Feature: scenario-comparison', () => {
  describe('Gate G4 web flow (8.3, 8.5, 8.6, 9.3)', () => {
    it.each(['en-US', 'es-MX'] as const)(
      'the comparable result shows the table with deltas and Source controls (%s)',
      async (locale) => {
        open(comparable, locale);
        const table = await screen.findByRole('table');
        expect(within(table).getAllByRole('rowheader')).toHaveLength(5);
        // 5 metrics x (1 baseline + 4 candidate cells) numeric cells, each with a Source control.
        expect(
          within(table).getAllByRole('button', {
            name: locale === 'en-US' ? /^Source: / : /^Fuente: /,
          }),
        ).toHaveLength(25);
        expect(within(table).getAllByText(/[+-]\d/u).length).toBeGreaterThanOrEqual(5);
        const bar = screen.getByRole('region', {
          name: locale === 'en-US' ? 'Data labels' : 'Etiquetas de datos',
        });
        expect(bar.textContent).toContain(locale === 'en-US' ? 'SIMULATED' : 'SIMULADO');
        expect(bar.textContent).toContain(
          locale === 'en-US' ? 'SYNTHETIC DEMAND' : 'DEMANDA SINTÉTICA',
        );
        expect(
          screen.queryByText(locale === 'en-US' ? 'Not compared' : 'No comparadas'),
        ).toBeNull();
      },
    );

    it.each(['en-US', 'es-MX'] as const)(
      'the incomparable result shows "Not compared" with the seed line and no table, delta or metric value (%s)',
      async (locale) => {
        open(incomparable, locale);
        expect(
          await screen.findByRole('heading', {
            name: locale === 'en-US' ? 'Not compared' : 'No comparadas',
          }),
        ).toBeTruthy();
        expect(
          screen.getByText(
            locale === 'en-US'
              ? 'random seed differs: baseline 42, candidate 43'
              : 'semilla aleatoria es distinto: línea base 42, candidata 43',
          ),
        ).toBeTruthy();
        expect(screen.queryByRole('table')).toBeNull();
        expect(document.body.textContent).not.toMatch(
          /\d\s(seconds|segundos|vehicles|vehículos|stops|paradas)/u,
        );
        const bar = screen.getByRole('region', {
          name: locale === 'en-US' ? 'Data labels' : 'Etiquetas de datos',
        });
        expect(bar.textContent).toContain(locale === 'en-US' ? 'SIMULATED' : 'SIMULADO');
        expect(bar.textContent).toContain(
          locale === 'en-US' ? 'SYNTHETIC DEMAND' : 'DEMANDA SINTÉTICA',
        );
      },
    );
  });
});
