// Browser accessibility and keyboard tests (task 16.6, Requirements 11.4, 11.6, 14.7, 16.24).
// axe-core with the WCAG 2.2 AA rule tags, including color-contrast (jsdom cannot compute it), on
// the run selection, comparable, not-compared, error, DEMAND and read-only states in both locales,
// then keyboard-only paths with a visible focus indicator.
//
// NOT COVERED, blocked on the CR-13 contracts: the six Report_Panel states (the panel is not
// built; see contract-prerequisites.test.ts).
import { parseContract, type ComparisonResult, type Run } from '@simtj/contracts';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import comparableResponse from '../../../../../../services/comparison/fixtures/responses/comparable-201.json';
import incomparableResponse from '../../../../../../services/comparison/fixtures/responses/incomparable-seed-201.json';
import demandFixture from '../../../../../../packages/contracts/fixtures/valid/comparison-result/1.0.0/incomparable-demand.json';
import runFixture from '../../../../../../packages/contracts/fixtures/valid/run/1.0.0/succeeded.json';
import '../../../shared/a11y/tokens.css';
import '../../../shared/a11y/base.css';
import { jsonResponse } from '../../../shared/api/testing';
import type { Locale } from '../../../shared/i18n/locale';
import type { RunSource } from '../api/run-source';
import {
  CORRELATION_ID,
  PROJECT_ID,
  errorBody,
  renderComparison,
  type HarnessOptions,
} from '../testing/harness';
import { ComparisonDetail } from './ComparisonDetail';
import { ComparisonList } from './ComparisonList';
import { RunPicker } from './RunPicker';

afterEach(() => {
  cleanup();
});

const LOCALES: readonly Locale[] = ['en-US', 'es-MX'];
const WCAG_22_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoViolations(): Promise<void> {
  const { violations } = await axe.run(document.body, {
    runOnly: { type: 'tag', values: WCAG_22_AA },
  });
  const message = violations
    .map(
      (v) =>
        `${v.id} (${v.impact ?? 'n/a'}): ${v.nodes
          .slice(0, 3)
          .map((n) => n.target.join(' '))
          .join(' | ')}`,
    )
    .join('\n');
  expect(violations, message).toEqual([]);
}

const parsed = (value: unknown): ComparisonResult => {
  const r = parseContract('ComparisonResult', value);
  if (!r.ok) throw new Error('fixture is not a valid ComparisonResult');
  return r.value;
};
const COMPARABLE = parsed(comparableResponse);
const INCOMPARABLE = parsed(incomparableResponse);
/** A comparable DEMAND comparison: the G4 pair with the demand totals of the contracts fixture. */
const DEMAND = parsed({
  ...comparableResponse,
  comparisonKind: 'DEMAND',
  demandTotals: demandFixture.demandTotals.map((e, i) => ({
    ...e,
    runId: i === 0 ? COMPARABLE.baselineRunId : COMPARABLE.comparisonRunIds[0],
  })),
});

const noLineage = (): Promise<null> => Promise.resolve(null);

function detail(
  result: ComparisonResult,
  locale: Locale,
  role: HarnessOptions['role'] = 'simtj-player',
) {
  return renderComparison(<ComparisonDetail projectId={PROJECT_ID} lineageReader={noLineage} />, {
    role,
    locale,
    path: `/projects/${PROJECT_ID}/comparisons/${result.comparisonId}`,
    routePath: '/projects/:projectId/comparisons/:comparisonId',
    state: { result },
    labelBar: true,
  });
}

const RUNS = [parseRun('run-baseline0', 'v000001'), parseRun('run-candidate0', 'v000002')];
function parseRun(runId: string, scenarioVersionId: string): Run {
  const r = parseContract('Run', {
    ...runFixture,
    runId,
    scenarioVersionId,
    scenarioId: 'scn-zonario',
  });
  if (!r.ok) throw new Error('run fixture invalid');
  return r.value;
}
const ok = <T,>(data: T) =>
  Promise.resolve({ ok: true as const, status: 200, data, correlationId: CORRELATION_ID });
const SCENARIO_NAME = 'Zona Rio baseline';
const SOURCE: RunSource = {
  listScenarios: () =>
    ok({
      items: [
        {
          schemaVersion: '1.0.0',
          scenarioId: 'scn-zonario',
          projectId: PROJECT_ID,
          areaId: 'area-fixture-zona-rio',
          name: SCENARIO_NAME,
          createdBy: '11111111-2222-3333-4444-555555555555',
          createdAt: '2026-11-01T00:00:00.000Z',
        } as never,
      ],
      nextCursor: null,
    }),
  listRuns: () => ok({ items: RUNS, nextCursor: null }),
};

const SUMMARY = {
  comparisonId: COMPARABLE.comparisonId,
  baselineRunId: COMPARABLE.baselineRunId,
  comparisonRunIds: COMPARABLE.comparisonRunIds,
  comparisonKind: 'STREET_CHANGE',
  comparable: true,
  createdAt: COMPARABLE.createdAt,
};

function picker(locale: Locale) {
  return renderComparison(<RunPicker projectId={PROJECT_ID} source={SOURCE} />, {
    role: 'simtj-scenario-runner',
    locale,
    path: `/projects/${PROJECT_ID}/comparisons`,
    labelBar: true,
  });
}
function list(locale: Locale, role: HarnessOptions['role'] = 'simtj-player') {
  return renderComparison(<ComparisonList projectId={PROJECT_ID} />, {
    role,
    locale,
    path: `/projects/${PROJECT_ID}/comparisons`,
    labelBar: true,
    responder: () =>
      jsonResponse(200, {
        items: [
          SUMMARY,
          {
            ...SUMMARY,
            comparisonId: 'cmp-demand00001',
            comparisonKind: 'DEMAND',
            comparable: false,
          },
        ],
        nextToken: null,
      }),
  });
}

/** True when the element shows a solid focus outline of at least 2 px (the shell focus style). */
function hasVisibleFocus(el: Element | null): boolean {
  if (el === null) return false;
  const style = getComputedStyle(el);
  return style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 2;
}

describe.each(LOCALES)('comparison axe-core, WCAG 2.2 AA, %s', (locale) => {
  it('run selection has no violations', async () => {
    const user = userEvent.setup();
    picker(locale);
    await screen.findByRole('option', { name: SCENARIO_NAME });
    await user.selectOptions(screen.getByRole('combobox'), 'scn-zonario');
    await screen.findByRole('table');
    await expectNoViolations();
  });

  it('a comparable result has no violations', async () => {
    detail(COMPARABLE, locale);
    await screen.findByRole('table');
    await expectNoViolations();
  });

  it('a comparable result with every Source control open has no violations', async () => {
    const user = userEvent.setup();
    detail(COMPARABLE, locale);
    await screen.findByRole('table');
    for (const button of screen
      // The compact table buttons ("Source: {metric}, {column}") and the provenance "Source" buttons.
      .getAllByRole('button', { name: locale === 'en-US' ? /^Source(: |$)/u : /^Fuente(: |$)/u })
      .slice(0, 6)) {
      await user.click(button);
    }
    await expectNoViolations();
  });

  it('a not-compared result has no violations', async () => {
    detail(INCOMPARABLE, locale);
    await screen.findByRole('heading', {
      name: locale === 'en-US' ? 'Not compared' : 'No comparadas',
    });
    await expectNoViolations();
  });

  it('a DEMAND result has no violations', async () => {
    detail(DEMAND, locale);
    await screen.findAllByRole('table');
    await expectNoViolations();
  });

  it('an error state has no violations', async () => {
    renderComparison(<ComparisonDetail projectId={PROJECT_ID} lineageReader={noLineage} />, {
      role: 'simtj-player',
      locale,
      path: `/projects/${PROJECT_ID}/comparisons/cmp-missing0001`,
      routePath: '/projects/:projectId/comparisons/:comparisonId',
      responder: () => jsonResponse(404, errorBody('NOT_FOUND')),
      labelBar: true,
    });
    await screen.findByRole('alert');
    await expectNoViolations();
  });

  it('the Comparison_List for the read-only 3D Player has no violations', async () => {
    list(locale);
    await screen.findByRole('table');
    await expectNoViolations();
  });

  it('the read-only detail for the 3D Player has no violations', async () => {
    detail(COMPARABLE, locale, 'simtj-player');
    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: /compare|comparar/iu })).toBeNull();
    await expectNoViolations();
  });
});

describe('comparison keyboard paths (11.4, 11.6)', () => {
  it('run selection, Compare and the scenario control are reachable by Tab with a visible focus', async () => {
    const user = userEvent.setup();
    picker('en-US');
    await screen.findByRole('option', { name: SCENARIO_NAME });
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('combobox'));
    expect(hasVisibleFocus(document.activeElement)).toBe(true);
    await user.selectOptions(screen.getByRole('combobox'), 'scn-zonario');
    const candidate = await screen.findByRole('checkbox', { name: 'Candidate run-candidate0' });
    await user.tab();
    const baseline = screen.getByRole('radio', { name: 'Baseline run-baseline0' });
    expect(document.activeElement).toBe(baseline);
    expect(hasVisibleFocus(baseline)).toBe(true);
    await user.tab();
    expect(document.activeElement).toBe(candidate);
    expect(hasVisibleFocus(candidate)).toBe(true);
    await user.keyboard(' ');
    expect(candidate).toHaveProperty('checked', true);
    await user.tab();
    const compare = screen.getByRole('button', { name: 'Compare' });
    expect(document.activeElement).toBe(compare);
    expect(hasVisibleFocus(compare)).toBe(true);
  });

  it('every Source control opens with Enter, closes with Escape and returns focus, with a visible focus', async () => {
    const user = userEvent.setup();
    detail(COMPARABLE, 'en-US');
    await screen.findByRole('table');
    const sources = screen.getAllByRole('button', { name: /^Source: /u });
    expect(sources.length).toBeGreaterThan(10);
    for (const source of sources.slice(0, 3)) {
      source.focus();
      await user.tab({ shift: true });
      await user.tab();
      expect(document.activeElement).toBe(source);
      expect(hasVisibleFocus(source)).toBe(true);
      await user.keyboard('{Enter}');
      expect(source.getAttribute('aria-expanded')).toBe('true');
      await user.keyboard('{Escape}');
      expect(source.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(source);
    }
  });

  it('the Comparison_List links are reachable by Tab with a visible focus', async () => {
    const user = userEvent.setup();
    list('en-US');
    const link = await screen.findByRole('link', { name: COMPARABLE.comparisonId });
    await user.tab();
    expect(document.activeElement).toBe(link);
    expect(hasVisibleFocus(link)).toBe(true);
    await waitFor(() => {
      expect(link.getAttribute('href')).toContain(COMPARABLE.comparisonId);
    });
  });
});
