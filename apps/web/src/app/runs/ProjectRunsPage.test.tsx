// Runs page and its list: links per status, filters, "Load more", and the 10 s refresh that stops
// when nothing is in progress or the tab is hidden. The API is a fake router; nothing is mocked in
// the list itself.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '../../shared/api/testing';
import { installEventBus } from '../../shared/events/use-bus';
import { installSessionReader } from '../../shared/session/active-session';
import { createRouter, page, projectFixture, renderScreen } from '../testing';
import { ProjectScope } from '../projects/ProjectScope';
import { mkRun, mkScenario } from './runs-fixtures';
import { ProjectRunsPage } from './ProjectRunsPage';

const PROJECT = 'prj-zona';
const RUNS: Record<string, unknown[]> = {
  'scn-a': [
    mkRun('run-live1', 'scn-a', 'RUNNING', '2026-11-01T10:00:00Z'),
    mkRun('run-done1', 'scn-a', 'SUCCEEDED', '2026-11-01T09:00:00Z'),
  ],
  'scn-b': [
    mkRun('run-bad1', 'scn-b', 'FAILED', '2026-11-01T08:00:00Z'),
    mkRun('run-cancel1', 'scn-b', 'CANCELLED', '2026-11-01T07:00:00Z'),
  ],
};

function show(runs: Record<string, unknown[]> = RUNS, counter?: { runs: number }) {
  return renderScreen(
    <Routes>
      <Route
        path="/projects/:projectId/runs"
        element={
          <ProjectScope>
            <ProjectRunsPage />
          </ProjectScope>
        }
      />
    </Routes>,
    {
      path: `/projects/${PROJECT}/runs`,
      responder: createRouter({
        'GET /projects/:projectId': () => jsonResponse(200, projectFixture(PROJECT, 'Zona Rio')),
        'GET /projects/:projectId/scenarios': () =>
          page([mkScenario('scn-a', 'Alpha'), mkScenario('scn-b', 'Beta')]),
        'GET /scenarios/:scenarioId/runs': ({ params }) => {
          if (counter) counter.runs += 1;
          return page(runs[params['scenarioId'] ?? ''] ?? []);
        },
      }),
    },
  );
}

const rowOf = async (runId: string): Promise<HTMLElement> => {
  const cell = await screen.findByRole('rowheader', { name: new RegExp(runId) });
  return cell.closest('tr') as HTMLElement;
};
const href = (row: HTMLElement, name: RegExp): string | null =>
  within(row).getByRole('link', { name }).getAttribute('href');

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  cleanup();
  installSessionReader(null);
  installEventBus(null);
});

describe('ProjectRunsPage', () => {
  it('lists every run, newest first, with the links for its status', async () => {
    show();
    await rowOf('run-live1');
    const rows = screen.getAllByTestId('run-row');
    expect(rows.map((r) => r.getAttribute('data-status'))).toEqual([
      'RUNNING',
      'SUCCEEDED',
      'FAILED',
      'CANCELLED',
    ]);

    const live = await rowOf('run-live1');
    expect(href(live, /Watch live/)).toBe(`/projects/${PROJECT}/runs/run-live1/live`);
    expect(within(live).queryByRole('link', { name: /Replay/ })).toBeNull();
    expect(href(live, /Alpha/)).toBe(
      `/projects/${PROJECT}/editor?scenarioId=scn-a&versionId=v000002`,
    );

    const done = await rowOf('run-done1');
    expect(href(done, /Replay 3D/)).toBe(`/projects/${PROJECT}/playback?runId=run-done1&view=3d`);
    expect(href(done, /Replay 2D/)).toBe(`/projects/${PROJECT}/playback?runId=run-done1&view=2d`);
    expect(within(done).queryByRole('link', { name: /Watch live/ })).toBeNull();

    for (const id of ['run-bad1', 'run-cancel1']) {
      const row = await rowOf(id);
      expect(href(row, /Details/)).toBe(`/projects/${PROJECT}/runs/${id}/live`);
      expect(within(row).queryByRole('link', { name: /Replay/ })).toBeNull();
    }
    expect(within(live).getByTitle('run-live1')).toBeTruthy();
  });

  it('filters by status and scenario', async () => {
    show();
    await rowOf('run-live1');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'failed' } });
    expect(screen.getAllByTestId('run-row')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'inProgress' } });
    expect(screen.getAllByTestId('run-row')).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'all' } });
    fireEvent.change(screen.getByLabelText('Scenario'), { target: { value: 'scn-b' } });
    expect(screen.getAllByTestId('run-row')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'succeeded' } });
    expect(screen.queryAllByTestId('run-row')).toHaveLength(0);
    expect(screen.getByText('No runs match these filters.')).toBeTruthy();
  });

  it('shows an error state with Retry when the scenarios cannot be read', async () => {
    renderScreen(
      <Routes>
        <Route
          path="/projects/:projectId/runs"
          element={
            <ProjectScope>
              <ProjectRunsPage />
            </ProjectScope>
          }
        />
      </Routes>,
      {
        path: `/projects/${PROJECT}/runs`,
        responder: createRouter({
          'GET /projects/:projectId': () => jsonResponse(200, projectFixture(PROJECT, 'Zona Rio')),
        }),
      },
    );
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('refreshes every 10 s while a run is in progress, then stops', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const counter = { runs: 0 };
    const data: Record<string, unknown[]> = {
      'scn-a': [mkRun('run-live1', 'scn-a', 'RUNNING', '2026-11-01T10:00:00Z')],
    };
    show(data, counter);
    await rowOf('run-live1');
    const afterLoad = counter.runs;
    expect(afterLoad).toBeGreaterThan(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    // Only the scenario with the running run is read again.
    expect(counter.runs).toBe(afterLoad + 1);

    data['scn-a'] = [mkRun('run-live1', 'scn-a', 'SUCCEEDED', '2026-11-01T10:00:00Z')];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    await waitFor(() => {
      expect(href(screen.getByTestId('run-row'), /Replay 3D/)).toContain('run-live1');
    });
    const afterDone = counter.runs;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(counter.runs).toBe(afterDone);
  });

  it('does not refresh while the tab is hidden', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const counter = { runs: 0 };
    show({ 'scn-a': [mkRun('run-live1', 'scn-a', 'RUNNING', '2026-11-01T10:00:00Z')] }, counter);
    await rowOf('run-live1');
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const before = counter.runs;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(counter.runs).toBe(before);
  });
});
