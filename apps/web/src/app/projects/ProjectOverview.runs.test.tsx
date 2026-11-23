// The overview's "Recent runs" is the shared runs list: first 10 rows, the right link per status,
// and no "Counted from … up to 5 scenarios" limitation note.
import { cleanup, screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { jsonResponse } from '../../shared/api/testing';
import { installEventBus } from '../../shared/events/use-bus';
import { installSessionReader } from '../../shared/session/active-session';
import { mkRun, mkScenario, PROJECT } from '../runs/runs-fixtures';
import { createRouter, page, projectFixture, renderScreen } from '../testing';
import { ProjectOverview } from './ProjectOverview';
import { ProjectScope } from './ProjectScope';

afterEach(() => {
  cleanup();
  installSessionReader(null);
  installEventBus(null);
});

function show(runs: unknown[]) {
  return renderScreen(
    <Routes>
      <Route
        path="/projects/:projectId"
        element={
          <ProjectScope>
            <ProjectOverview />
          </ProjectScope>
        }
      />
    </Routes>,
    {
      path: `/projects/${PROJECT}`,
      responder: createRouter({
        'GET /projects/:projectId': () => jsonResponse(200, projectFixture(PROJECT, 'Zona Rio')),
        'GET /projects/:projectId/areas': () => page([]),
        'GET /projects/:projectId/scenarios': () => page([mkScenario('scn-a', 'Alpha')]),
        'GET /scenarios/:scenarioId/runs': () => page(runs),
      }),
    },
  );
}

describe('ProjectOverview recent runs', () => {
  it('shows the first 10 runs with per-status links and a link to all runs', async () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      mkRun(
        `run-n${String(i).padStart(2, '0')}`,
        'scn-a',
        i === 0 ? 'RUNNING' : 'SUCCEEDED',
        `2026-11-01T${String(21 - i).padStart(2, '0')}:00:00Z`,
      ),
    );
    show(many);
    const region = await screen.findByRole('region', { name: 'Recent runs' });
    const rows = await within(region).findAllByTestId('run-row');
    expect(rows).toHaveLength(10);
    const running = rows.find((r) => r.getAttribute('data-status') === 'RUNNING') as HTMLElement;
    expect(
      within(running)
        .getByRole('link', { name: /Watch live/ })
        .getAttribute('href'),
    ).toBe(`/projects/${PROJECT}/runs/run-n00/live`);
    const done = rows.find((r) => r.getAttribute('data-status') === 'SUCCEEDED') as HTMLElement;
    expect(
      within(done)
        .getByRole('link', { name: /Replay 2D/ })
        .getAttribute('href'),
    ).toMatch(/\/playback\?runId=run-n\d\d&view=2d$/);
    expect(within(region).getByRole('link', { name: 'View all runs' }).getAttribute('href')).toBe(
      `/projects/${PROJECT}/runs`,
    );
    expect(screen.queryByText(/Counted from the latest runs/)).toBeNull();
  });

  it('shows the empty text when there are no runs', async () => {
    show([]);
    expect(await screen.findByText('No runs yet.')).toBeTruthy();
  });
});
