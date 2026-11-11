import type { ComparisonResult } from '@simtj/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { jsonResponse } from '../../../shared/api/testing';
import { g4Response, comparableFixture, outOfRangeFixture, parsed } from '../testing/fixtures';
import {
  CORRELATION_ID,
  PROJECT_ID,
  errorBody,
  renderComparison,
  type HarnessOptions,
} from '../testing/harness';
import { ComparisonDetail } from './ComparisonDetail';

const liveText = (): string | null =>
  document.querySelector('[aria-live="polite"]')?.textContent ?? null;

const noLineage = (): Promise<null> => Promise.resolve(null);

function show(result: ComparisonResult, o: Partial<HarnessOptions> = {}) {
  return renderComparison(<ComparisonDetail projectId={PROJECT_ID} lineageReader={noLineage} />, {
    role: 'simtj-player',
    path: `/projects/${PROJECT_ID}/comparisons/${result.comparisonId}`,
    routePath: '/projects/:projectId/comparisons/:comparisonId',
    state: { result },
    labelBar: true,
    ...o,
  });
}

/** A comparable fixture whose first delta has a zero baseline (percent is not computable). */
function withZeroBaseline(): ComparisonResult {
  const base = comparableFixture();
  const [first, ...rest] = base.deltas;
  if (first === undefined) throw new Error('fixture has deltas');
  return parsed('ComparisonResult', {
    ...base,
    deltas: [
      {
        ...first,
        baseline: 0,
        candidate: 5,
        delta: 5,
        deltaPercent: null,
        deltaPercentReason: 'ZERO_BASELINE',
        outcome: 'REGRESSED',
      },
      ...rest,
    ],
  });
}

describe('Feature: scenario-comparison', () => {
  describe('ComparisonDetail, comparable result', () => {
    it('shows the table with captions, scopes, formatted values, Source controls and the labels (8.3, 9.3, 9.5, 11.1, 11.2)', () => {
      const result = comparableFixture();
      show(result);
      const table = screen.getByRole('table', {
        name: `Comparison against baseline ${result.baselineRunId}`,
      });
      expect(within(table).getByText('120.0 seconds')).toBeTruthy();
      expect(within(table).getByText('108.0 seconds')).toBeTruthy();
      expect(within(table).getByText('-12.0 seconds')).toBeTruthy();
      expect(within(table).getByText('-10.0%')).toBeTruthy();
      expect(within(table).getByText('1,000 vehicles')).toBeTruthy();
      expect(within(table).getByText('+100 vehicles')).toBeTruthy();
      expect(within(table).getAllByText('Better').length).toBe(2);
      for (const th of within(table).getAllByRole('columnheader')) {
        expect(['col', 'colgroup']).toContain(th.getAttribute('scope'));
      }
      expect(within(table).getAllByRole('rowheader').length).toBeGreaterThan(0);
      // A Source control on every numeric cell: 2 metrics x (baseline + 4 candidate cells).
      expect(within(table).getAllByRole('button', { name: 'Source' })).toHaveLength(10);
      // The Label_Bar says simulated and synthetic demand.
      const bar = screen.getByRole('region', { name: 'Data labels' });
      expect(bar.textContent).toContain('SIMULATED');
      expect(bar.textContent).toContain('SYNTHETIC DEMAND');
    });

    it('gives the baseline and candidate headers an id and tabIndex -1 for evidence links (SC-14)', () => {
      const result = comparableFixture();
      show(result);
      for (const runId of [result.baselineRunId, ...result.comparisonRunIds]) {
        const header = document.getElementById(`run-${runId}`);
        expect(header?.tagName).toBe('TH');
        expect(header?.getAttribute('tabindex')).toBe('-1');
      }
    });

    it('has no sort, filter, collapse or hide control and one class for every outcome (9.7, 11.3)', () => {
      const result = parsed('ComparisonResult', {
        ...comparableFixture(),
        deltas: comparableFixture().deltas.map((d, i) =>
          i === 0
            ? { ...d, outcome: 'REGRESSED', candidate: 130, delta: 10, deltaPercent: 8.3333333 }
            : d,
        ),
      });
      show(result);
      expect(screen.queryByRole('button', { name: /sort|filter|hide|collapse/i })).toBeNull();
      const outcomes = screen.getAllByText(/^(Better|Worse|No change)$/);
      expect(new Set(outcomes.map((o) => o.closest('td')?.className)).size).toBe(1);
      expect(screen.getAllByText('Worse')).toHaveLength(1);
      expect(screen.getAllByText('Better')).toHaveLength(1);
    });

    it('describes each outcome with the non-causal sentence (11.7)', () => {
      show(comparableFixture());
      expect(
        screen.getAllByText(
          'In this simulation, Mean travel time was 12.0 seconds lower than the baseline',
        ),
      ).toHaveLength(1);
    });

    it('shows the id and creation time, the simulated note, the single-seed and same-version notices', () => {
      const result = comparableFixture();
      show(result);
      expect(
        screen.getByRole('heading', { name: `Comparison ${result.comparisonId}` }),
      ).toBeTruthy();
      expect(screen.getByText(/Created .*2026/u)).toBeTruthy();
      expect(screen.getByText(/simulated runs that use synthetic demand/u)).toBeTruthy();
      expect(
        screen.getByText(
          'Each run used one random seed (42). Differences may include random variation and are not statistically tested.',
        ),
      ).toBeTruthy();
      expect(
        screen.getByText(
          'Candidate run-candidate0 uses the same scenario version as the baseline.',
        ),
      ).toBeTruthy();
    });

    it('announces the loaded comparison once', async () => {
      show(comparableFixture());
      await waitFor(() => {
        expect(liveText()).toBe('Comparison loaded: 1 candidates compared');
      });
    });

    it('renders the es-MX copy', () => {
      show(comparableFixture(), { locale: 'es-MX' });
      expect(screen.getByRole('table', { name: /Comparación contra la línea base/u })).toBeTruthy();
      expect(screen.getAllByText('Mejor').length).toBe(2);
      expect(screen.getAllByText('Fuente').length).toBeGreaterThan(0);
    });
  });

  describe('percent that is not computable (9.5)', () => {
    it('shows "n/a (baseline is 0)" for a zero baseline, never 0 or Infinity', () => {
      show(withZeroBaseline());
      const cell = screen.getByText('n/a (baseline is 0)');
      expect(cell.closest('td')?.textContent).not.toMatch(/Infinity|NaN/u);
      expect(screen.queryByText('0.0%')).toBeNull();
    });

    it('shows the OUT_OF_RANGE text for a percent that cannot be expressed', () => {
      show(outOfRangeFixture());
      expect(screen.getByText('n/a (change is too large to express as a percentage)')).toBeTruthy();
    });

    it('shows the es-MX text', () => {
      show(withZeroBaseline(), { locale: 'es-MX' });
      expect(screen.getByText('n/d (la línea base es 0)')).toBeTruthy();
    });
  });

  describe('ComparisonDetail, incomparable result (8.5, 8.6)', () => {
    it('says Not compared, names the mismatch and renders no table, delta or metric value', () => {
      const result = g4Response('incomparable-seed-201.json');
      show(result);
      expect(screen.getByRole('heading', { name: 'Not compared' })).toBeTruthy();
      expect(screen.getByText('random seed differs: baseline 42, candidate 43')).toBeTruthy();
      expect(screen.queryByRole('table')).toBeNull();
      expect(document.body.textContent).not.toMatch(/\d seconds|vehicles|\d stops/u);
      // Provenance stays reachable (IDs only).
      expect(screen.getAllByRole('button', { name: 'Source' }).length).toBeGreaterThan(0);
      // Labels stay visible.
      expect(screen.getByRole('region', { name: 'Data labels' }).textContent).toContain(
        'SIMULATED',
      );
    });

    it('announces the number of input differences', async () => {
      show(g4Response('incomparable-seed-201.json'));
      await waitFor(() => {
        expect(liveText()).toBe('Runs not compared: 1 input differences');
      });
    });

    it('uses the es-MX wording', () => {
      show(g4Response('incomparable-seed-201.json'), { locale: 'es-MX' });
      expect(screen.getByRole('heading', { name: 'No comparadas' })).toBeTruthy();
      expect(
        screen.getByText('semilla aleatoria es distinto: línea base 42, candidata 43'),
      ).toBeTruthy();
    });
  });

  describe('loading from the API', () => {
    it('fetches by ID when no router state is given, and shows the table', async () => {
      const result = g4Response('comparable-201.json');
      const harness = renderComparison(
        <ComparisonDetail projectId={PROJECT_ID} lineageReader={noLineage} />,
        {
          role: 'simtj-scenario-runner',
          path: `/projects/${PROJECT_ID}/comparisons/${result.comparisonId}`,
          routePath: '/projects/:projectId/comparisons/:comparisonId',
          responder: () => jsonResponse(200, result),
        },
      );
      await screen.findByRole('table');
      expect(harness.calls[0]?.method).toBe('GET');
      expect(new URL(harness.calls[0]?.url ?? '').pathname).toBe(
        `/comparisons/${result.comparisonId}`,
      );
    });

    it('shows the Error_Presenter copy and the reference for NOT_FOUND, with no metric value', async () => {
      renderComparison(<ComparisonDetail projectId={PROJECT_ID} lineageReader={noLineage} />, {
        role: 'simtj-player',
        path: `/projects/${PROJECT_ID}/comparisons/cmp-missing0001`,
        routePath: '/projects/:projectId/comparisons/:comparisonId',
        responder: () => jsonResponse(404, errorBody('NOT_FOUND')),
      });
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain(CORRELATION_ID);
      expect(alert.textContent).not.toContain('Server text that must never be shown.');
      expect(screen.queryByRole('table')).toBeNull();
    });
  });
});
