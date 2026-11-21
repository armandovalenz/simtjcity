// Overview conformance to design/screens/01-project-overview, within the truthfulness rules:
// KPI cards show counts from the API or an empty/error state, and the run action says why it is off.
// Requirements: 21.1; product.md truthfulness rules 1, 2 and 7.
import { cleanup, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installEventBus } from '../../shared/events/use-bus';
import { installSessionReader } from '../../shared/session/active-session';
import { jsonResponse } from '../../shared/api/testing';
import {
  createRouter,
  errorResponse,
  polyfillDialog,
  projectFixture,
  renderScreen,
} from '../testing';
import { ProjectOverview } from './ProjectOverview';
import { ProjectScope } from './ProjectScope';

const ID = 'prj-zona';
const FIXTURES = resolve(process.cwd(), '..', '..', 'packages', 'contracts', 'fixtures', 'valid');
const fixture = (dir: string, file: string): unknown =>
  JSON.parse(readFileSync(join(FIXTURES, dir, 'unversioned', file), 'utf8')) as unknown;

beforeEach(() => {
  polyfillDialog();
});
afterEach(() => {
  cleanup();
  installSessionReader(null);
  installEventBus(null);
});

function show(table: Parameters<typeof createRouter>[0]) {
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
      path: `/projects/${ID}`,
      responder: createRouter({
        'GET /projects/:projectId': () => jsonResponse(200, projectFixture(ID, 'Zona Rio')),
        ...table,
      }),
    },
  );
}

const kpiValue = (label: string): string | null => {
  const term = screen.getByText(label, { selector: 'dt' });
  return term.nextElementSibling?.textContent ?? null;
};

describe('ProjectOverview data panels', () => {
  it('counts what the API returned and lists scenarios and runs', async () => {
    show({
      'GET /projects/:projectId/areas': () =>
        jsonResponse(200, fixture('study-area-page', 'page.json')),
      'GET /projects/:projectId/scenarios': () =>
        jsonResponse(200, fixture('scenario-page', 'page.json')),
      'GET /scenarios/:scenarioId/runs': () => jsonResponse(200, fixture('run-page', 'page.json')),
    });
    const scenarios = await screen.findByRole('region', { name: 'Scenarios' });
    expect(
      await within(scenarios).findByRole('rowheader', { name: /Zona Río baseline/ }),
    ).toBeTruthy();
    // The scenario page has a nextCursor, so the count is a lower bound and says so.
    expect(kpiValue('Scenarios')).toBe('1+');
    expect(within(scenarios).getByRole('link', { name: /Open \(2D\)/ })).toBeTruthy();
    expect(await screen.findByRole('region', { name: 'Recent runs' })).toBeTruthy();
  });

  it('shows empty states and zero counts for an empty project', async () => {
    show({
      'GET /projects/:projectId/areas': () =>
        jsonResponse(200, fixture('study-area-page', 'empty-last-page.json')),
      'GET /projects/:projectId/scenarios': () =>
        jsonResponse(200, fixture('scenario-page', 'empty-last-page.json')),
    });
    expect(await screen.findByText('No scenarios yet.')).toBeTruthy();
    expect(screen.getByText(/No study areas yet/)).toBeTruthy();
    expect(kpiValue('Study areas')).toBe('0');
    expect(kpiValue('Scenarios')).toBe('0');
  });

  it('shows "Not available", not a zero, when a list fails to load', async () => {
    show({
      'GET /projects/:projectId/areas': () => errorResponse('NOT_FOUND'),
      'GET /projects/:projectId/scenarios': () => errorResponse('NOT_FOUND'),
    });
    await screen.findAllByRole('alert');
    expect(kpiValue('Study areas')).toBe('Not available');
    expect(kpiValue('Runs')).toContain('Not available');
  });

  it('disables "Run simulation" and links the reason', async () => {
    show({});
    const button = await screen.findByRole('button', { name: 'Run simulation' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    const reasonId = button.getAttribute('aria-describedby');
    expect(reasonId).not.toBeNull();
    expect(document.getElementById(reasonId ?? '')?.textContent).toContain("isn't available");
  });

  it('shows no engine version, search, or invented metric', async () => {
    show({});
    await screen.findByRole('heading', { name: 'Zona Rio' });
    expect(screen.queryByText(/SUMO \d/)).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
  });
});
