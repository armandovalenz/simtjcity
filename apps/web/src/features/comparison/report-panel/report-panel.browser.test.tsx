// Report_Panel browser accessibility and keyboard tests (task 16.6, Requirements 17.18, 17.19).
// axe-core with the WCAG 2.2 AA rule tags, including color-contrast, on the six panel states in both
// locales, then the keyboard-only path with a visible focus indicator.
//
// The Evaluation_API is not built yet: every response is a scripted fake served from the committed
// contract fixtures in packages/contracts/fixtures/evaluation/valid. No real evaluation ran.
import { parseContract, type ComparisonResult, type EvaluationRequestView } from '@simtj/contracts';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import comparableResponse from '../../../../../../services/comparison/fixtures/responses/comparable-201.json';
import incomparableResponse from '../../../../../../services/comparison/fixtures/responses/incomparable-seed-201.json';
import failedFixture from '../../../../../../packages/contracts/fixtures/evaluation/valid/view-failed.json';
import insufficientFixture from '../../../../../../packages/contracts/fixtures/evaluation/valid/view-insufficient-data.json';
import queuedFixture from '../../../../../../packages/contracts/fixtures/evaluation/valid/view-queued.json';
import incomparableViewFixture from '../../../../../../packages/contracts/fixtures/evaluation/valid/view-succeeded-incomparable.json';
import succeededFixture from '../../../../../../packages/contracts/fixtures/evaluation/valid/view-succeeded.json';
import '../../../shared/a11y/tokens.css';
import '../../../shared/a11y/base.css';
import { jsonResponse } from '../../../shared/api/testing';
import type { Locale } from '../../../shared/i18n/locale';
import { PROJECT_ID, renderComparison, type HarnessOptions } from '../testing/harness';
import { ComparisonDetail } from '../views/ComparisonDetail';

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

function parseResult(value: unknown): ComparisonResult {
  const r = parseContract('ComparisonResult', value);
  if (!r.ok) throw new Error('fixture is not a valid ComparisonResult');
  return r.value;
}
const COMPARABLE = parseResult(comparableResponse);
const INCOMPARABLE = parseResult(incomparableResponse);

/** A committed `EvaluationRequestView` fixture pointed at the runs of `result`. */
function viewFor(fixture: unknown, result: ComparisonResult): EvaluationRequestView {
  const candidate = result.comparisonRunIds[0] ?? '';
  const text = JSON.stringify(fixture)
    .replaceAll('cmp-001', result.comparisonId)
    .replaceAll('run-001', result.baselineRunId)
    .replaceAll('run-002', candidate);
  const r = parseContract('EvaluationRequestView', JSON.parse(text) as unknown);
  if (!r.ok) throw new Error('fixture is not a valid EvaluationRequestView');
  return r.value;
}

function panel(
  result: ComparisonResult,
  locale: Locale,
  role: HarnessOptions['role'],
  view: EvaluationRequestView | null,
) {
  return renderComparison(
    <ComparisonDetail projectId={PROJECT_ID} lineageReader={() => Promise.resolve(null)} />,
    {
      role,
      locale,
      path: `/projects/${PROJECT_ID}/comparisons/${result.comparisonId}`,
      routePath: '/projects/:projectId/comparisons/:comparisonId',
      state: { result },
      labelBar: true,
      responder: (call) =>
        call.url.includes('comparisonId=')
          ? jsonResponse(200, {
              items:
                view === null
                  ? []
                  : [
                      {
                        requestId: view.requestId,
                        reportId: 'rep-001',
                        goal: view.goal,
                        locale: view.locale,
                        createdAt: view.createdAt,
                      },
                    ],
            })
          : jsonResponse(200, view),
    },
  );
}

function hasVisibleFocus(el: Element | null): boolean {
  if (el === null) return false;
  const style = getComputedStyle(el);
  return style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 2;
}

const TEXT = {
  'en-US': {
    report: 'Interpretation',
    inProgress: 'Evaluation in progress',
    failed: 'The evaluation failed.',
    insufficient: 'There is not enough data to evaluate these runs.',
    notAllowed: "Your role can't request AI evaluations.",
  },
  'es-MX': {
    report: 'Interpretación',
    inProgress: 'Evaluación en curso',
    failed: 'La evaluación falló.',
    insufficient: 'No hay datos suficientes para evaluar estas ejecuciones.',
    notAllowed: 'Tu rol no puede solicitar evaluaciones de IA.',
  },
} as const;

describe.each(LOCALES)('Report_Panel axe-core, WCAG 2.2 AA, %s', (locale) => {
  const text = TEXT[locale];
  it('report state has no violations', async () => {
    panel(COMPARABLE, locale, 'simtj-scenario-admin', viewFor(succeededFixture, COMPARABLE));
    await screen.findByRole('article', { name: text.report });
    await expectNoViolations();
  });
  it('in-progress state has no violations', async () => {
    panel(COMPARABLE, locale, 'simtj-scenario-admin', viewFor(queuedFixture, COMPARABLE));
    await screen.findAllByText(text.inProgress);
    await expectNoViolations();
  });
  it('failed state has no violations', async () => {
    panel(COMPARABLE, locale, 'simtj-scenario-admin', viewFor(failedFixture, COMPARABLE));
    await screen.findByText(text.failed);
    await expectNoViolations();
  });
  it('insufficient-data state has no violations', async () => {
    panel(COMPARABLE, locale, 'simtj-scenario-admin', viewFor(insufficientFixture, COMPARABLE));
    await screen.findByText(text.insufficient);
    await expectNoViolations();
  });
  it('not-comparable state has no violations', async () => {
    panel(
      INCOMPARABLE,
      locale,
      'simtj-scenario-admin',
      viewFor(incomparableViewFixture, INCOMPARABLE),
    );
    await screen.findByRole('article', { name: text.report });
    await expectNoViolations();
  });
  it('request-not-allowed state has no violations', async () => {
    panel(COMPARABLE, locale, 'simtj-scenario-runner', null);
    await screen.findByText(text.notAllowed);
    await expectNoViolations();
  });
});

describe('Report_Panel keyboard path (17.18)', () => {
  it('reaches the summary, selectors, request control and evidence links by Tab with a visible focus', async () => {
    const user = userEvent.setup();
    panel(COMPARABLE, 'en-US', 'simtj-scenario-admin', viewFor(succeededFixture, COMPARABLE));
    const article = await screen.findByRole('article', { name: 'Interpretation' });
    const wanted = [
      screen.getByRole('button', { name: /English/u }),
      screen.getByRole('combobox', { name: 'Report language' }),
      screen.getByRole('combobox', { name: 'Goal' }),
      screen.getByRole('button', { name: 'Request evaluation' }),
      ...Array.from(article.querySelectorAll('a')),
    ];
    expect(wanted.length).toBeGreaterThan(4);
    const reached = new Set<Element>();
    for (let i = 0; i < 80 && reached.size < wanted.length; i += 1) {
      await user.tab();
      const active = document.activeElement;
      if (active !== null && wanted.includes(active as HTMLElement)) {
        expect(hasVisibleFocus(active)).toBe(true);
        reached.add(active);
      }
    }
    expect([...reached]).toHaveLength(wanted.length);
    // Activating an evidence link with the keyboard moves focus to the run column header.
    const link = article.querySelector('a');
    if (link === null) throw new Error('evidence link');
    link.focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement?.id).toBe(link.getAttribute('href')?.slice(1));
    expect(hasVisibleFocus(document.activeElement)).toBe(true);
  });
});
