// A Spín card drafted outside the editor can be reviewed in the editor: the conversation and the
// card survive a route change inside one project, the card links to the editor, and its state
// follows the editor's port. Rendered through the real route tree (`AppRoutes`); the feature
// modules are LABELED FAKES (the registry is mocked), and the editor's port is a LABELED FAKE.
// No approval endpoint is called.
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '../../shared/api/testing';
import { installEventBus } from '../../shared/events/use-bus';
import {
  HelperBridgeProvider,
  type HelperProposalAvailability,
  type HelperProposalPort,
} from '../../shared/helper/helper-bridge';
import { HelperWidgetMount } from '../../shared/helper/HelperWidgetMount';
import { installSessionReader } from '../../shared/session/active-session';
import { AppRoutes } from '../routes';
import {
  CORRELATION_ID,
  createRouter,
  page,
  polyfillDialog,
  projectFixture,
  renderScreen,
} from '../testing';

const fakes = vi.hoisted(() => ({
  /** The port the FAKE editor registers while it is mounted; `null` registers nothing. */
  port: null as HelperProposalPort | null,
  editorMounts: 0,
}));

// FAKE feature modules: the editor registers `fakes.port` like the real editor does (task 19);
// the comparison stub offers a plain in-app link so the test can leave it.
vi.mock('../features/registry', async () => {
  const lazy = await vi.importActual<typeof import('../features/retryable-lazy')>(
    '../features/retryable-lazy',
  );
  const bridgeModule = await vi.importActual<typeof import('../../shared/helper/helper-bridge')>(
    '../../shared/helper/helper-bridge',
  );
  function FakeEditor(): ReactElement {
    bridgeModule.useHelperProposalPort(fakes.port);
    useEffect(() => {
      fakes.editorMounts += 1;
    }, []);
    return <p data-testid="feature-editor">fake editor</p>;
  }
  function FakeComparison(): ReactElement {
    const navigate = useNavigate();
    return (
      <button type="button" onClick={() => void navigate('/projects/prj-2/comparison')}>
        other project
      </button>
    );
  }
  const entry = (C: () => ReactElement) =>
    lazy.retryableLazy(() => Promise.resolve({ default: C }));
  return {
    FEATURES: {
      editor: entry(FakeEditor),
      playback: entry(() => <p>fake playback</p>),
      realtime: entry(() => <p>fake realtime</p>),
      comparison: entry(FakeComparison),
    },
    // The replay page waits for its parts forever: the test only needs the shell around it.
    loadReplayParts: () => new Promise(() => undefined),
    loadRealtimeController: () => Promise.reject(new Error('not used in these tests')),
    loadLiveParts: () => Promise.reject(new Error('not used in these tests')),
  };
});

const PROJECT = 'prj-1';
const OTHER = 'prj-2';
const RUN = 'run-r1';
const REVIEW = {
  type: 'reviewScenarioProposal',
  proposalId: 'prop-001',
  candidateId: 'cand-001',
  scenarioId: 'scn-001',
  sourceScenarioVersionId: 'v000003',
  networkRevisionId: 'net-001',
  operations: [{ opId: 'op-001', type: 'REVERSE_DIRECTION', edgeId: 'e1' }],
  rationale: 'Reversing the segment shortens the detour.',
  assumptions: ['Demand holds steady during the peak hour.'],
  requiresUserApproval: true,
  validated: true,
  simulated: false,
} as const;
const EDITOR_HREF = `/projects/${PROJECT}/editor?scenarioId=scn-001&versionId=v000003`;

function responder(): ReturnType<typeof createRouter> {
  return createRouter({
    'GET /projects': () => page([projectFixture(PROJECT, 'Demo'), projectFixture(OTHER, 'Other')]),
    'GET /projects/:projectId': (ctx) =>
      jsonResponse(200, projectFixture(ctx.params['projectId'] ?? PROJECT, 'Demo')),
    'POST /projects/:projectId/ai/helper/chat': () =>
      jsonResponse(200, {
        sessionId: 'session-helper-test-one',
        reply: 'Here is a suggestion.',
        citations: [],
        uiActions: [REVIEW],
        disclosure: 'AI',
        correlationId: CORRELATION_ID,
      }),
  });
}

/** A LABELED FAKE of the editor adapter: answers `availability`, never saves anything. */
function fakePort(initial: HelperProposalAvailability = 'READY'): HelperProposalPort {
  return {
    availability: () => initial,
    preview: () => undefined,
    clearPreview: () => undefined,
    accept: () => Promise.resolve({ kind: 'REJECTED' }),
    reject: () => Promise.resolve({ kind: 'REJECTED' }),
    subscribe: () => () => undefined,
  };
}

function start(path: string): ReturnType<typeof renderScreen> {
  return renderScreen(<AppRoutes fallbackMode="off" onSignOut={() => undefined} />, {
    responder: responder(),
    role: 'simtj-scenario-admin',
    path,
  });
}

async function draftCard(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Spín' }));
  await user.type(screen.getByLabelText('Message to Spín'), 'reverse e1{Enter}');
  await screen.findByRole('group', { name: 'Suggested change' });
  return user;
}
const card = (): HTMLElement => screen.getByRole('group', { name: 'Suggested change' });

beforeEach(() => {
  polyfillDialog();
  fakes.port = fakePort();
  fakes.editorMounts = 0;
});
afterEach(() => {
  installSessionReader(null);
  installEventBus(null);
});

describe('a Spín card drafted outside the editor', () => {
  it('keeps the conversation and the card from playback to the editor, where the card becomes actionable', async () => {
    const s = start(`/projects/${PROJECT}/playback?runId=${RUN}`);
    const user = await draftCard();
    expect(card().getAttribute('data-proposal-state')).toBe('NO_EDITOR');
    const link = within(card()).getByRole('link', { name: 'Open in editor at version v000003' });
    expect(link.getAttribute('href')).toBe(EDITOR_HREF);
    await user.click(link);
    await screen.findByTestId('feature-editor');
    expect(s.location()).toBe(EDITOR_HREF);
    // Same transcript, same card, now READY through the editor's port.
    expect(screen.getByText('reverse e1')).toBeTruthy();
    expect(screen.getByText('Here is a suggestion.')).toBeTruthy();
    await waitFor(() => {
      expect(card().getAttribute('data-proposal-state')).toBe('PROPOSED');
    });
    expect(within(card()).queryByRole('link', { name: /Open in editor/ })).toBeNull();
    expect(within(card()).getByRole('button', { name: 'Accept' })).toHaveProperty(
      'disabled',
      false,
    );
    expect(s.requests('POST', `/projects/${PROJECT}/ai/helper/chat`)).toHaveLength(1);
  });

  it('keeps the conversation from comparison to the editor', async () => {
    start(`/projects/${PROJECT}/comparison`);
    const user = await draftCard();
    await user.click(within(card()).getByRole('link', { name: /Open in editor/ }));
    await screen.findByTestId('feature-editor');
    expect(screen.getByText('Here is a suggestion.')).toBeTruthy();
    await waitFor(() => {
      expect(card().getAttribute('data-proposal-state')).toBe('PROPOSED');
    });
  });

  it('reaches the link by keyboard and opens the editor with Enter', async () => {
    const s = start(`/projects/${PROJECT}/playback?runId=${RUN}`);
    const user = await draftCard();
    const link = within(card()).getByRole('link', { name: /Open in editor/ });
    link.focus();
    expect(document.activeElement).toBe(link);
    await user.keyboard('{Enter}');
    await screen.findByTestId('feature-editor');
    expect(s.location()).toBe(EDITOR_HREF);
  });

  it('starts a new conversation when the project changes', async () => {
    start(`/projects/${PROJECT}/comparison`);
    const user = await draftCard();
    await user.click(screen.getByRole('button', { name: 'other project' }));
    await waitFor(() => {
      expect(screen.queryByText('Here is a suggestion.')).toBeNull();
    });
    await user.click(await screen.findByRole('button', { name: 'Spín' }));
    expect(screen.queryByText('reverse e1')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Suggested change' })).toBeNull();
  });

  it('starts a new conversation when only the project prop changes (the widget key)', async () => {
    function Switcher(): ReactElement {
      const [projectId, setProjectId] = useState(PROJECT);
      return (
        <HelperBridgeProvider>
          <button
            type="button"
            onClick={() => {
              setProjectId(OTHER);
            }}
          >
            switch project
          </button>
          <HelperWidgetMount projectId={projectId} />
        </HelperBridgeProvider>
      );
    }
    const s = renderScreen(<Switcher />, { responder: responder(), role: 'simtj-scenario-admin' });
    act(() => {
      // The session keeps the first project active, so only the key can reset the chat.
      s.writer.addVisibleProjects([PROJECT, OTHER]);
      s.writer.setActiveProject(PROJECT);
    });
    const user = await draftCard();
    await user.click(screen.getByRole('button', { name: 'switch project' }));
    await user.click(await screen.findByRole('button', { name: 'Spín' }));
    expect(screen.queryByText('reverse e1')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Suggested change' })).toBeNull();
  });

  it('drops the conversation when the session signs out', async () => {
    const s = start(`/projects/${PROJECT}/comparison`);
    await draftCard();
    act(() => {
      s.writer.setClaims(null);
    });
    await waitFor(() => {
      expect(screen.queryByText('Here is a suggestion.')).toBeNull();
    });
  });
});
