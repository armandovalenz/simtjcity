// Report_Panel render tests (task 15.7, Requirement 17). The Evaluation_API is NOT built yet: every
// response here is a scripted fake served from the committed contract fixtures under
// packages/contracts/fixtures/evaluation. No real evaluation ran in these tests.
import type { ComparisonResult, EvaluationRequestView } from '@simtj/contracts';
import { act, fireEvent, screen, waitFor, within, configure } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, type FakeResponder, type FetchCall } from '../../../shared/api/testing';
import {
  comparableFixture,
  evaluationViewFixture,
  incomparableDemandFixture,
} from '../testing/fixtures';
import { CORRELATION_ID, PROJECT_ID, errorBody, renderComparison } from '../testing/harness';
import { ComparisonDetail } from '../views/ComparisonDetail';

// The panel is a lazy chunk: its first render can exceed the 1 s default when the suite runs in parallel.
configure({ asyncUtilTimeout: 5000 });

const noLineage = (): Promise<null> => Promise.resolve(null);
const LIST_PATH = `/projects/${PROJECT_ID}/ai/evaluation-requests`;

function retarget(result: ComparisonResult) {
  const candidate = result.comparisonRunIds[0];
  if (candidate === undefined) throw new Error('fixture has a candidate');
  return {
    comparisonId: result.comparisonId,
    baselineRunId: result.baselineRunId,
    candidateRunId: candidate,
  };
}

interface Script {
  /** Summaries returned by the list route (a function re-evaluated on each call). */
  list: () => readonly { requestId: string; goal: string | null }[];
  /** View returned by each GET of a request, by call count for that request. */
  view: (n: number) => EvaluationRequestView;
  post?: (call: FetchCall, n: number) => Response;
}

function responder(script: Script): FakeResponder {
  let gets = 0;
  let posts = 0;
  return (call) => {
    const url = new URL(call.url);
    if (call.method === 'POST' && url.pathname === LIST_PATH) {
      return (script.post ?? (() => jsonResponse(404, errorBody('NOT_FOUND'))))(call, posts++);
    }
    if (call.method === 'GET' && url.pathname === LIST_PATH) {
      return jsonResponse(200, {
        items: script.list().map((s) => ({
          requestId: s.requestId,
          reportId: 'rep-001',
          goal: s.goal,
          locale: 'en-US',
          createdAt: '2026-10-30T20:00:00Z',
        })),
      });
    }
    if (call.method === 'GET' && url.pathname.startsWith(`${LIST_PATH}/`)) {
      return jsonResponse(200, script.view(gets++));
    }
    return jsonResponse(404, errorBody('NOT_FOUND'));
  };
}

function show(
  result: ComparisonResult,
  role: 'simtj-player' | 'simtj-scenario-admin' | 'simtj-scenario-runner' | null,
  r: FakeResponder,
  locale: 'en-US' | 'es-MX' = 'en-US',
) {
  return renderComparison(<ComparisonDetail projectId={PROJECT_ID} lineageReader={noLineage} />, {
    role,
    locale,
    path: `/projects/${PROJECT_ID}/comparisons/${result.comparisonId}`,
    routePath: '/projects/:projectId/comparisons/:comparisonId',
    state: { result },
    responder: r,
  });
}

afterEach(() => {
  vi.useRealTimers();
});

/** Activates "Open report" and returns the report article inside the Report_Viewer. */
async function openReport(
  button = 'Open report',
  article = 'Interpretation',
): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: button }));
  return screen.findByRole('article', { name: article });
}

describe('Feature: scenario-comparison', () => {
  describe('Report_Panel against a scripted fake Evaluation_API (17)', () => {
    it('lists the summaries of this comparison and opens the first report in the Report_Viewer, labelled as AI interpretation (17.1, 17.2, 17.3, 17.6, 17.7, 17.8)', async () => {
      const result = comparableFixture();
      const view = evaluationViewFixture('view-succeeded.json', retarget(result));
      const h = show(
        result,
        'simtj-player',
        responder({
          list: () => [{ requestId: 'req-001', goal: 'reduce_travel_time' }],
          view: () => view,
        }),
      );
      // The panel holds no report body: the report opens in the modal Report_Viewer.
      const evaluations = await screen.findByRole('region', { name: 'Evaluations' });
      expect(await within(evaluations).findByRole('button', { name: 'Open report' })).toBeTruthy();
      expect(screen.queryByRole('article', { name: 'Interpretation' })).toBeNull();
      const panel = await openReport();
      const dialog = panel.closest('dialog');
      expect(dialog?.getAttribute('aria-labelledby')).toBeTruthy();
      expect(screen.getByRole('dialog', { name: 'Evaluation report' })).toBe(dialog);
      const list = h.calls.find((c) => c.method === 'GET' && c.url.includes('comparisonId='));
      expect(new URL(list?.url ?? 'x:').pathname).toBe(LIST_PATH);
      expect(new URL(list?.url ?? 'x:').searchParams.get('comparisonId')).toBe(result.comparisonId);
      expect(
        screen
          .getByRole('button', { name: /Reduce travel time, English/u })
          .getAttribute('aria-pressed'),
      ).toBe('true');
      // The label stands above the narrative; the numbers are the stored ones.
      const text = panel.textContent;
      expect(text.indexOf('AI interpretation of simulated results')).toBeGreaterThan(-1);
      expect(text.indexOf('AI interpretation')).toBeLessThan(text.indexOf('The candidate lowers'));
      // The Findings are a table of the stored numbers, display rounding only (17.5).
      const findings = within(panel).getByRole('table', {
        name: 'Computed numbers this report cites',
      });
      const row = within(findings).getByRole('row', { name: /Mean travel time/u });
      expect(
        within(row)
          .getAllByRole('cell')
          .map((c) => c.textContent),
      ).toEqual([
        retarget(result).candidateRunId,
        '210.0 seconds',
        '195.0 seconds',
        '-15.0 seconds',
        'Better',
        `${result.baselineRunId}${retarget(result).candidateRunId}`,
      ]);
      expect(
        within(panel).getByText('Demand is synthetic, so the change is a simulated effect only.'),
      ).toBeTruthy();
      expect(within(panel).getByText(/Consider repeating the comparison/u)).toBeTruthy();
      // A 3D Player holds evaluation.view but not evaluation.request: no request control.
      expect(screen.queryByRole('button', { name: 'Request evaluation' })).toBeNull();
      expect(document.querySelector('[data-in-progress]')).toBeNull();
    });

    it('an evidence link closes the Report_Viewer and moves focus to the run column header of the Comparison_Table (17.18, SC-14)', async () => {
      const result = comparableFixture();
      const view = evaluationViewFixture('view-succeeded.json', retarget(result));
      show(
        result,
        'simtj-player',
        responder({ list: () => [{ requestId: 'req-001', goal: null }], view: () => view }),
      );
      const panel = await openReport();
      const link = within(panel).getAllByRole('link', { name: retarget(result).candidateRunId })[0];
      if (link === undefined) throw new Error('evidence link');
      expect(link.getAttribute('href')).toBe(`#run-${retarget(result).candidateRunId}`);
      fireEvent.click(link);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement?.id).toBe(`run-${retarget(result).candidateRunId}`);
    });

    it('sends the POST body with an Idempotency-Key, polls every 2 s until SUCCEEDED, announces once and refetches the list once (17.4, 17.10, 17.13)', async () => {
      const result = comparableFixture();
      const t = retarget(result);
      const queued = evaluationViewFixture('view-queued.json', t);
      const running = evaluationViewFixture('view-running.json', t);
      const done = evaluationViewFixture('view-succeeded.json', t);
      let listed = false;
      const h = show(
        result,
        'simtj-scenario-admin',
        responder({
          list: () => (listed ? [{ requestId: 'req-001', goal: null }] : []),
          view: (n) => [queued, running, done][Math.min(n, 2)] as EvaluationRequestView,
          post: () =>
            jsonResponse(202, {
              requestId: 'req-001',
              status: 'QUEUED',
              correlationId: CORRELATION_ID,
            }),
        }),
      );
      expect(await screen.findByText('No evaluations yet for this comparison.')).toBeTruthy();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      fireEvent.click(screen.getByRole('button', { name: 'Request evaluation' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      const post = h.calls.find((c) => c.method === 'POST');
      expect(JSON.parse(post?.body ?? '{}')).toEqual({
        comparisonId: result.comparisonId,
        locale: 'en-US',
      });
      const key = post?.headers['Idempotency-Key'] ?? '';
      expect(key.length).toBeGreaterThanOrEqual(16);
      expect(key.length).toBeLessThanOrEqual(128);
      // QUEUED: in progress text, no narrative.
      expect(screen.getByText('Evaluation in progress')).toBeTruthy();
      expect(screen.queryByRole('article', { name: 'Interpretation' })).toBeNull();
      const gets = (): number =>
        h.calls.filter((c) => c.method === 'GET' && c.url.includes('/req-001')).length;
      expect(gets()).toBe(1);
      listed = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1999);
      });
      expect(gets()).toBe(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(gets()).toBe(2);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(gets()).toBe(3);
      expect(screen.getByRole('button', { name: 'Open report' })).toBeTruthy();
      // Terminal: polling stopped, and the list was refetched once (initial + once).
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(gets()).toBe(3);
      expect(
        h.calls.filter((c) => c.method === 'GET' && c.url.includes('comparisonId=')).length,
      ).toBe(2);
    });

    it('announces the in-progress text once through the Live_Region (17.10)', async () => {
      const result = comparableFixture();
      const queued = evaluationViewFixture('view-queued.json', retarget(result));
      show(
        result,
        'simtj-scenario-admin',
        responder({ list: () => [{ requestId: 'req-001', goal: null }], view: () => queued }),
      );
      await waitFor(() => {
        expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain(
          'Evaluation in progress',
        );
      });
      // The body shows the same text as plain text, not a second live region.
      expect(document.querySelectorAll('[aria-live]').length).toBe(1);
      // The heartbeat sits beside the text; it is decorative and the text stays the status.
      const body = await screen.findByText('Evaluation in progress', { selector: 'p' });
      const icon = body.querySelector('[data-in-progress]');
      expect(icon).not.toBeNull();
      expect(icon?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    });

    it('shows the Evaluation_API message and correlation ID for FAILED and INSUFFICIENT_DATA, with no narrative (17.11)', async () => {
      const result = comparableFixture();
      for (const [file, text] of [
        ['view-failed.json', 'The evaluation failed.'],
        ['view-insufficient-data.json', 'There is not enough data to evaluate these runs.'],
      ] as const) {
        const view = evaluationViewFixture(file, retarget(result));
        const h = show(
          result,
          'simtj-player',
          responder({ list: () => [{ requestId: 'req-001', goal: null }], view: () => view }),
        );
        const alert = await screen.findByText(text);
        const box = alert.closest('[role="alert"]');
        expect(box?.textContent).toContain('Reference: 11111111-2222-3333-4444-555555555555');
        expect(document.querySelector('[data-in-progress]')).toBeNull();
        expect(box?.textContent).toContain(view.message ?? view.failure?.message ?? '?');
        expect(screen.queryByRole('article', { name: 'Interpretation' })).toBeNull();
        // The comparison stays rendered.
        expect(screen.getByRole('table', { name: /Comparison against baseline/u })).toBeTruthy();
        h.unmount();
      }
    });

    it('a FORBIDDEN POST shows evaluation.requestNotAllowed and the comparison stays rendered (17.15, 17.16)', async () => {
      const result = comparableFixture();
      show(
        result,
        'simtj-scenario-admin',
        responder({
          list: () => [],
          view: () => evaluationViewFixture('view-queued.json'),
          post: () => jsonResponse(403, errorBody('FORBIDDEN')),
        }),
      );
      fireEvent.click(await screen.findByRole('button', { name: 'Request evaluation' }));
      expect(await screen.findByText("Your role can't request AI evaluations.")).toBeTruthy();
      expect(screen.getByRole('table', { name: /Comparison against baseline/u })).toBeTruthy();
    });

    it('a role without evaluation.request and no reports gets requestNotAllowed and no control (17.15)', async () => {
      const result = comparableFixture();
      show(
        result,
        'simtj-scenario-runner',
        responder({ list: () => [], view: () => evaluationViewFixture('view-queued.json') }),
      );
      expect(await screen.findByText("Your role can't request AI evaluations.")).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Request evaluation' })).toBeNull();
    });

    it('no panel at all without a Role that may view evaluations', async () => {
      const result = comparableFixture();
      const h = show(
        result,
        null,
        responder({ list: () => [], view: () => evaluationViewFixture('view-queued.json') }),
      );
      await screen.findByRole('table', { name: /Comparison against baseline/u });
      expect(screen.queryByRole('heading', { name: 'Evaluations' })).toBeNull();
      expect(h.calls.some((c) => c.url.includes('/ai/'))).toBe(false);
    });

    it('beside "Not compared" the panel states evaluation cannot give a causal reading (17.1, 17.9)', async () => {
      const result = incomparableDemandFixture();
      const t = retarget(result);
      const view = evaluationViewFixture('view-succeeded-incomparable.json', t);
      show(
        result,
        'simtj-player',
        responder({ list: () => [{ requestId: 'req-001', goal: null }], view: () => view }),
      );
      expect(await screen.findByRole('heading', { name: 'Not compared' })).toBeTruthy();
      // The panel says so next to "Open report", and the report repeats it.
      const evaluations = await screen.findByRole('region', { name: 'Evaluations' });
      expect(within(evaluations).getByText(/cannot give a causal reading/u)).toBeTruthy();
      const panel = await openReport();
      expect(within(panel).getByText(/cannot give a causal reading/u)).toBeTruthy();
      expect(within(panel).queryByRole('heading', { name: 'Findings' })).toBeNull();
      // Before any report, the panel itself says so.
    });

    it('says so before any report exists when the comparison was not compared', async () => {
      const result = incomparableDemandFixture();
      show(
        result,
        'simtj-scenario-admin',
        responder({ list: () => [], view: () => evaluationViewFixture('view-queued.json') }),
      );
      expect(await screen.findByText(/cannot give a causal reading/u)).toBeTruthy();
    });

    it('withholds AI text that contains banned wording instead of showing it (11.8)', async () => {
      const result = comparableFixture();
      const view = evaluationViewFixture('view-succeeded.json', retarget(result));
      if (view.report === undefined) throw new Error('fixture has a report');
      const bad: EvaluationRequestView = {
        ...view,
        report: { ...view.report, narrative: 'This change will reduce delay everywhere.' },
      };
      show(
        result,
        'simtj-player',
        responder({ list: () => [{ requestId: 'req-001', goal: null }], view: () => bad }),
      );
      const panel = await openReport();
      expect(panel.textContent).not.toContain('will reduce');
      expect(within(panel).getByText(/was withheld/u)).toBeTruthy();
    });

    it('renders the report in es-MX with the Spanish label (17.6)', async () => {
      const result = comparableFixture();
      const view = evaluationViewFixture('view-succeeded.json', retarget(result));
      show(
        result,
        'simtj-player',
        responder({ list: () => [{ requestId: 'req-001', goal: null }], view: () => view }),
        'es-MX',
      );
      const panel = await openReport('Abrir informe', 'Interpretación');
      expect(screen.getByRole('dialog', { name: 'Informe de evaluación' })).toBeTruthy();
      expect(panel.textContent).toContain('Interpretación de IA de resultados simulados');
    });

    it('the Report_Viewer opens with focus on its title, wraps Tab, and Close or Escape return focus to "Open report" (17.1)', async () => {
      const result = comparableFixture();
      const view = evaluationViewFixture('view-succeeded.json', retarget(result));
      show(
        result,
        'simtj-player',
        responder({ list: () => [{ requestId: 'req-001', goal: null }], view: () => view }),
      );
      const opener = await screen.findByRole('button', { name: 'Open report' });
      expect(opener.getAttribute('aria-haspopup')).toBe('dialog');
      fireEvent.click(opener);
      const dialog = await screen.findByRole('dialog', { name: 'Evaluation report' });
      expect(dialog.hasAttribute('open')).toBe(true);
      expect(document.activeElement).toBe(
        within(dialog).getByRole('heading', { name: 'Evaluation report' }),
      );
      expect(within(dialog).getByText(`Comparison ${result.comparisonId}`)).toBeTruthy();
      // Tab from the last control wraps to the first (Close); Shift+Tab from the first wraps back.
      const close = within(dialog).getByRole('button', { name: 'Close' });
      const links = within(dialog).getAllByRole('link');
      const last = links.at(-1);
      if (last === undefined) throw new Error('evidence links');
      last.focus();
      fireEvent.keyDown(dialog, { key: 'Tab' });
      expect(document.activeElement).toBe(close);
      fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
      expect(document.activeElement).toBe(last);
      // Close returns focus to the opener.
      fireEvent.click(close);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open report' }));
      // Escape does the same.
      fireEvent.click(screen.getByRole('button', { name: 'Open report' }));
      const again = await screen.findByRole('dialog', { name: 'Evaluation report' });
      fireEvent.keyDown(again, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open report' }));
      // The comparison stays rendered behind it the whole time.
      expect(screen.getByRole('table', { name: /Comparison against baseline/u })).toBeTruthy();
    });

    it('the Report_Viewer splits the narrative into text paragraphs, never HTML, and names the scenario versions (17.6, 18.2)', async () => {
      const result = comparableFixture();
      const view = evaluationViewFixture('view-succeeded.json', retarget(result));
      const report = view.report;
      if (report === undefined) throw new Error('fixture has a report');
      const narrative = 'First paragraph <b>not bold</b>.\n\n  Second paragraph.\n\n\n';
      show(
        result,
        'simtj-player',
        responder({
          list: () => [{ requestId: 'req-001', goal: null }],
          view: () => ({ ...view, report: { ...report, narrative } }),
        }),
      );
      const panel = await openReport();
      const paragraphs = panel.querySelectorAll('[data-narrative] > p');
      expect([...paragraphs].map((p) => p.textContent)).toEqual([
        'First paragraph <b>not bold</b>.',
        'Second paragraph.',
      ]);
      expect(panel.querySelector('b')).toBeNull();
      // The label stays above the first paragraph.
      const label = within(panel).getByText(/^AI interpretation of simulated results/u);
      expect(
        label.compareDocumentPosition(paragraphs[0] as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      // Scenario reads answer 404 here, so the versions keep the runId form.
      expect(
        within(panel).getByText(new RegExp(`${result.baselineRunId}.*v000001`, 'u')),
      ).toBeTruthy();
    });

    it('reuses one Idempotency-Key across an Api_Client retry of the same activation (17.13)', async () => {
      const result = comparableFixture();
      const h = show(
        result,
        'simtj-scenario-admin',
        responder({
          list: () => [],
          view: () => evaluationViewFixture('view-queued.json', retarget(result)),
          post: (_c, n) =>
            n === 0
              ? jsonResponse(503, errorBody('SERVICE_UNAVAILABLE', true))
              : jsonResponse(202, {
                  requestId: 'req-001',
                  status: 'QUEUED',
                  correlationId: CORRELATION_ID,
                }),
        }),
      );
      fireEvent.click(await screen.findByRole('button', { name: 'Request evaluation' }));
      await screen.findByText('Evaluation in progress');
      const posts = h.calls.filter((c) => c.method === 'POST');
      expect(posts.length).toBe(2);
      expect(posts[0]?.headers['Idempotency-Key']).toBe(posts[1]?.headers['Idempotency-Key']);
      // A second activation uses a different key.
      fireEvent.click(screen.getByRole('button', { name: 'Request evaluation' }));
      await waitFor(() => {
        expect(h.calls.filter((c) => c.method === 'POST').length).toBeGreaterThan(2);
      });
      const third = h.calls.filter((c) => c.method === 'POST')[2];
      expect(third?.headers['Idempotency-Key']).not.toBe(posts[0]?.headers['Idempotency-Key']);
    });
  });
});
