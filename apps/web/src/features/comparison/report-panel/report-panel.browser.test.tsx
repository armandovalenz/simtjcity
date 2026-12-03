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
    openReport: 'Open report',
    inProgress: 'Evaluation in progress',
    failed: 'The evaluation failed.',
    insufficient: 'There is not enough data to evaluate these runs.',
    notAllowed: "Your role can't request AI evaluations.",
  },
  'es-MX': {
    report: 'Interpretación',
    openReport: 'Abrir informe',
    inProgress: 'Evaluación en curso',
    failed: 'La evaluación falló.',
    insufficient: 'No hay datos suficientes para evaluar estas ejecuciones.',
    notAllowed: 'Tu rol no puede solicitar evaluaciones de IA.',
  },
} as const;

/** Opens the modal Report_Viewer and waits for the report inside it (17.1). */
async function openViewer(text: (typeof TEXT)[Locale]): Promise<HTMLElement> {
  (await screen.findByRole('button', { name: text.openReport })).click();
  return screen.findByRole('article', { name: text.report });
}

describe.each(LOCALES)('Report_Panel axe-core, WCAG 2.2 AA, %s', (locale) => {
  const text = TEXT[locale];
  it('report state has no violations', async () => {
    panel(COMPARABLE, locale, 'simtj-scenario-admin', viewFor(succeededFixture, COMPARABLE));
    // The panel with its "Open report" button, then the open Report_Viewer.
    await screen.findByRole('button', { name: text.openReport });
    await expectNoViolations();
    await openViewer(text);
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
    await openViewer(text);
    await expectNoViolations();
  });
  it('request-not-allowed state has no violations', async () => {
    panel(COMPARABLE, locale, 'simtj-scenario-runner', null);
    await screen.findByText(text.notAllowed);
    await expectNoViolations();
  });
});

describe('Report_Panel keyboard path (17.1, 17.18)', () => {
  /** Tabs until every wanted element was focused once, each with a visible focus indicator. */
  async function tabThrough(
    user: ReturnType<typeof userEvent.setup>,
    wanted: readonly Element[],
  ): Promise<void> {
    const reached = new Set<Element>();
    for (let i = 0; i < 80 && reached.size < wanted.length; i += 1) {
      await user.tab();
      const active = document.activeElement;
      if (active !== null && wanted.includes(active)) {
        expect(hasVisibleFocus(active)).toBe(true);
        reached.add(active);
      }
    }
    expect([...reached]).toHaveLength(wanted.length);
  }

  it('reaches the summary, selectors, request control, "Open report" and, in the Report_Viewer, Close and the evidence links by Tab with a visible focus', async () => {
    const user = userEvent.setup();
    panel(COMPARABLE, 'en-US', 'simtj-scenario-admin', viewFor(succeededFixture, COMPARABLE));
    const opener = await screen.findByRole('button', { name: 'Open report' });
    await tabThrough(user, [
      screen.getByRole('button', { name: /English/u }),
      screen.getByRole('combobox', { name: 'Report language' }),
      screen.getByRole('combobox', { name: 'Goal' }),
      screen.getByRole('button', { name: 'Request evaluation' }),
      opener,
    ]);
    // Enter on "Open report" opens the modal Report_Viewer with focus on its title.
    opener.focus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Evaluation report' });
    const article = await screen.findByRole('article', { name: 'Interpretation' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    const links = Array.from(article.querySelectorAll('a'));
    expect(links.length).toBeGreaterThan(0);
    await tabThrough(user, [screen.getByRole('button', { name: 'Close' }), ...links]);
    // Escape closes it and returns focus to "Open report".
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open report' }));
    // An evidence link activated by keyboard closes the viewer and moves focus to the run column.
    await user.keyboard('{Enter}');
    const again = await screen.findByRole('article', { name: 'Interpretation' });
    const link = again.querySelector('a');
    if (link === null) throw new Error('evidence link');
    link.focus();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement?.id).toBe(link.getAttribute('href')?.slice(1));
    expect(hasVisibleFocus(document.activeElement)).toBe(true);
  });
});
