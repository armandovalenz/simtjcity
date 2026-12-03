// A render exception inside the Report_Panel stays inside it (17.11, 17.16): the comparison is
// still shown. The report view is replaced by a component that throws; the Evaluation_API is a
// scripted fake served from a committed contract fixture.
import { configure, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '../../../shared/api/testing';
import { comparableFixture, evaluationViewFixture } from '../testing/fixtures';
import { PROJECT_ID, renderComparison } from '../testing/harness';
import { ComparisonDetail } from '../views/ComparisonDetail';

// The panel is a lazy chunk: its first render can exceed the 1 s default when the suite runs in parallel.
configure({ asyncUtilTimeout: 5000 });

vi.mock('./ReportView', () => ({
  ReportView: (): never => {
    throw new Error('render failure inside the panel');
  },
}));

describe('Feature: scenario-comparison', () => {
  it('a render exception in the Report_Panel leaves the comparison rendered (17.11, 17.16)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = comparableFixture();
    const candidate = result.comparisonRunIds[0] ?? '';
    const view = evaluationViewFixture('view-succeeded.json', {
      comparisonId: result.comparisonId,
      baselineRunId: result.baselineRunId,
      candidateRunId: candidate,
    });
    renderComparison(
      <ComparisonDetail projectId={PROJECT_ID} lineageReader={() => Promise.resolve(null)} />,
      {
        role: 'simtj-player',
        path: `/projects/${PROJECT_ID}/comparisons/${result.comparisonId}`,
        routePath: '/projects/:projectId/comparisons/:comparisonId',
        state: { result },
        responder: (call) =>
          call.url.includes('comparisonId=')
            ? jsonResponse(200, {
                items: [
                  {
                    requestId: 'req-001',
                    reportId: 'rep-001',
                    goal: null,
                    locale: 'en-US',
                    createdAt: '2026-10-30T20:00:00Z',
                  },
                ],
              })
            : jsonResponse(200, view),
      },
    );
    // The report body renders only in the Report_Viewer, behind "Open report".
    fireEvent.click(await screen.findByRole('button', { name: 'Open report' }));
    expect(await screen.findByText('Something went wrong.')).toBeTruthy();
    expect(screen.getByRole('table', { name: /Comparison against baseline/u })).toBeTruthy();
  });
});
