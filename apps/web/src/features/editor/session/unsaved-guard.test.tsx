// Task 12.3: the in-app leave prompt under a data router (Requirements 11.6, 11.7, 15.8, 20.17). The
// shell does not mount a data router yet (G-08, web-shell-agent); this test mounts the editor under
// `createMemoryRouter`, the same `useBlocker` contract `createBrowserRouter` gives, so the prompt is
// verified before the shell switches. Scripted Api_Client and fetch (labeled fakes).
import type { Role } from '@simtj/contracts';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  HelperBridgeProvider,
  createHelperBridge,
  type HelperBridge,
} from '../../../shared/helper';
import { registerLiveRegion } from '../../../shared/a11y/announce';
import { ApiClientProvider } from '../../../shared/api/use-api-client';
import { RuntimeConfigProvider } from '../../../shared/config/runtime-config';
import { createEventBus } from '../../../shared/events/event-bus';
import { installEventBus } from '../../../shared/events/use-bus';
import { I18nProvider, SHIPPED_CATALOGS } from '../../../shared/i18n/i18n';
import { createRecordingLogger } from '../../../shared/logging/testing';
import { LoggerProvider } from '../../../shared/logging/use-logger';
import { installSessionReader } from '../../../shared/session/active-session';
import { createSessionStore } from '../../../shared/session/session-store';
import { EditorView } from '../EditorView';
import {
  NET_ID,
  PROJECT_ID,
  SCENARIO_ID,
  USER_SUB,
  emptyPatchSet,
  must,
  scenarioVersion,
} from '../testing/fixtures';
import {
  captureAnnouncements,
  errorResult,
  okResult,
  polyfillDialog,
  scriptedApi,
  stubArtifactFetch,
  type Scenery,
} from '../testing/render';
import { parseEditorRoute } from './route-params';
import { EditorStoreProvider } from './store';

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
  registerLiveRegion(null);
});

const CONFIG = {
  envName: 'dev',
  apiBaseUrl: 'https://api.example.invalid',
  cognitoRegion: 'us-east-1',
  cognitoUserPoolId: 'us-east-1_AbCdEf123',
  cognitoClientId: 'publicclient123',
  cognitoDomain: 'https://auth.example.invalid',
  iotEndpoint: 'abc123-ats.iot.us-east-1.amazonaws.com',
  tileStyleUrl: 'https://tiles.example.invalid/style.json',
  tileApiKey: 'abcdefgh'.concat('12345678'),
  tileAttribution: 'OpenStreetMap contributors',
  fallbackMode: 'off',
  emailSandbox: false,
} as const;

function mount(
  role: Role,
  query: string,
  extra: { bridge?: HelperBridge; override?: Scenery['override'] } = {},
) {
  polyfillDialog();
  const scene: Scenery = {
    patchSet: emptyPatchSet(),
    head: 'v000001',
    versionId: 'v000001',
    saveResponse: null,
    override: extra.override ?? {},
  };
  const { reader, writer } = createSessionStore();
  installSessionReader(reader);
  writer.setClaims({ userSub: USER_SUB, role, origin: 'managedLogin', accessExp: 2_000_000_000 });
  writer.setActiveProject(PROJECT_ID);
  writer.addVisibleProjects([PROJECT_ID]);
  const logger = createRecordingLogger();
  installEventBus(createEventBus(logger));
  const api = scriptedApi(scene);
  stubArtifactFetch(scene);
  const route = parseEditorRoute(query);
  const router = createMemoryRouter(
    [
      {
        path: '/editor',
        element: (
          <EditorStoreProvider projectId={PROJECT_ID} route={route}>
            <Link to="/elsewhere">Leave the editor</Link>
            {extra.bridge === undefined ? (
              <EditorView />
            ) : (
              <HelperBridgeProvider bridge={extra.bridge}>
                <EditorView />
              </HelperBridgeProvider>
            )}
          </EditorStoreProvider>
        ),
      },
      { path: '/elsewhere', element: <p>Somewhere else</p> },
    ],
    { initialEntries: [`/editor?${query}`] },
  );
  render(
    <I18nProvider
      environment={{ storage: null, languages: ['en-US'], document }}
      catalogs={SHIPPED_CATALOGS}
    >
      <RuntimeConfigProvider config={{ ...CONFIG }}>
        <LoggerProvider logger={logger}>
          <ApiClientProvider client={api}>
            <RouterProvider router={router} />
          </ApiClientProvider>
        </LoggerProvider>
      </RuntimeConfigProvider>
    </I18nProvider>,
  );
  return { router, api };
}

async function editPhase(): Promise<void> {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('option', { name: 'Intersection: b' }));
  const input = await screen.findByLabelText('Phase phase-0 duration (seconds)');
  await user.clear(input);
  await user.type(input, '25{Enter}');
  expect(screen.getByText('Cycle total: 45 s (baseline 40 s)')).toBeTruthy();
}

import { closePlaces, openPlaces, placeRow } from '../testing/places';
describe('Feature: 2d-editor unsaved-changes guard under a data router (11.6, 20.17)', () => {
  it('a route change with unsaved changes asks to leave, with "Stay" focused; Stay keeps the draft', async () => {
    const user = userEvent.setup();
    mount('simtj-scenario-admin', `scenarioId=${SCENARIO_ID}`);
    await editPhase();
    await user.click(screen.getByRole('link', { name: 'Leave the editor' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Unsaved changes' });
    expect(dialog.textContent).toContain('Leave without saving? Your changes will be lost.');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Stay' }));
    await user.click(screen.getByRole('button', { name: 'Stay' }));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog', { name: 'Unsaved changes' })).toBeNull();
    });
    expect(screen.getByText('Cycle total: 45 s (baseline 40 s)')).toBeTruthy();
    expect(screen.queryByText('Somewhere else')).toBeNull();
  });

  it('"Leave" proceeds with the navigation', async () => {
    const user = userEvent.setup();
    const { router } = mount('simtj-scenario-admin', `scenarioId=${SCENARIO_ID}`);
    await editPhase();
    await user.click(screen.getByRole('link', { name: 'Leave the editor' }));
    await user.click(await screen.findByRole('button', { name: 'Leave' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/elsewhere');
    });
  });

  it('without unsaved changes the route changes without a prompt', async () => {
    const user = userEvent.setup();
    const { router } = mount('simtj-scenario-admin', `scenarioId=${SCENARIO_ID}`);
    await screen.findByRole('option', { name: 'Intersection: b' });
    await user.click(screen.getByRole('link', { name: 'Leave the editor' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/elsewhere');
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('an unsaved Zone_Draft also asks, for a role that may save zones (20.17)', async () => {
    const user = userEvent.setup();
    mount('simtj-admin', `scenarioId=${SCENARIO_ID}`);
    await screen.findByText('Places zones-test0001');
    await screen.findByRole('button', { name: 'Edit places' });
    const dialog = await openPlaces(user);
    await user.type(within(placeRow(dialog, 'zone-centro')).getByRole('textbox'), ' Norte');
    await closePlaces(user, dialog);
    expect(screen.getByText('Unsaved zone changes')).toBeTruthy();
    await user.click(screen.getByRole('link', { name: 'Leave the editor' }));
    expect(await screen.findByRole('alertdialog', { name: 'Unsaved changes' })).toBeTruthy();
  });
  it('a successful save navigates to the new version without a prompt (save, then URL change)', async () => {
    const user = userEvent.setup();
    const { router } = mount('simtj-scenario-admin', `scenarioId=${SCENARIO_ID}`);
    await editPhase();
    await user.click(screen.getByRole('button', { name: 'Apply changes' }));
    await waitFor(() => {
      expect(router.state.location.search).toContain('versionId=v000002');
    });
    expect(screen.queryByRole('alertdialog', { name: 'Unsaved changes' })).toBeNull();
    expect(router.state.location.pathname).toBe('/editor');
    // The save cleared the dirty state: leaving now does not ask either.
    await user.click(screen.getByRole('link', { name: 'Leave the editor' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/elsewhere');
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
  it('a failed save keeps the prompt for the unsaved edit', async () => {
    const user = userEvent.setup();
    const { router } = mount('simtj-scenario-admin', `scenarioId=${SCENARIO_ID}`, {
      override: { 'versions.create': () => errorResult('INTERNAL_ERROR', { status: 500 }) },
    });
    await editPhase();
    await user.click(screen.getByRole('button', { name: 'Apply changes' }));
    await waitFor(() => {
      expect(screen.getByText('Cycle total: 45 s (baseline 40 s)')).toBeTruthy();
    });
    expect(router.state.location.search).not.toContain('versionId=v000002');
    await user.click(screen.getByRole('link', { name: 'Leave the editor' }));
    expect(await screen.findByRole('alertdialog', { name: 'Unsaved changes' })).toBeTruthy();
  });
  it('a Helper accept (adoptApprovedVersion) navigates to the new head without a prompt', async () => {
    const bridge = createHelperBridge();
    const { router } = mount('simtj-scenario-admin', `scenarioId=${SCENARIO_ID}`, {
      bridge,
      override: {
        'proposals.approve': () => okResult(scenarioVersion('v000002', 1), 201),
      },
    });
    await screen.findByRole('option', { name: 'Intersection: b' });
    const port = must(bridge.proposalPort());
    const outcome = await port.accept({
      type: 'reviewScenarioProposal',
      proposalId: 'prop-test0001',
      candidateId: 'c1',
      scenarioId: SCENARIO_ID,
      sourceScenarioVersionId: 'v000001',
      networkRevisionId: NET_ID,
      operations: [
        {
          opId: 'op-h1',
          type: 'SET_SIGNAL_PHASE',
          junctionId: 'b',
          phaseId: 'phase-0',
          durationSeconds: 25,
        },
      ],
      rationale: 'A longer green phase.',
      assumptions: ['Demand is synthetic.'],
      requiresUserApproval: true,
      validated: true,
      simulated: false,
    });
    expect(outcome.kind).toBe('ACCEPTED');
    await waitFor(() => {
      expect(router.state.location.search).toContain('versionId=v000002');
    });
    expect(screen.queryByRole('alertdialog', { name: 'Unsaved changes' })).toBeNull();
  });
});
