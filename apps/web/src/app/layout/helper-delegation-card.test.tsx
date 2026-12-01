// The Delegation card inside the Spín chat (spin-agent-delegation 4.1): a reply with a `delegation`
// object or a `showDelegation` action draws the card and polls the request; a reply with neither
// (the flag is off) draws none. The API is the scripted fake fetch of the app tests; the replies and
// views are validated by the real Api_Client against the contracts, so the shapes are the wire's.
import { act, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { jsonResponse } from '../../shared/api/testing';
import { installEventBus } from '../../shared/events/use-bus';
import { HelperBridgeProvider, createHelperBridge } from '../../shared/helper/helper-bridge';
import { HelperWidgetMount } from '../../shared/helper/HelperWidgetMount';
import { installSessionReader } from '../../shared/session/active-session';
import { CORRELATION_ID, createRouter, polyfillDialog, renderScreen } from '../testing';

const PROJECT = 'prj-1';
const SHOW = { type: 'showDelegation', target: 'evaluation', requestId: 'req-001' } as const;
const DELEGATION = { target: 'evaluation', requestId: 'req-001', comparisonId: 'cmp-001' } as const;

beforeEach(polyfillDialog);
afterEach(() => {
  cleanup();
  installSessionReader(null);
  installEventBus(null);
});

const chatReply = (over: Record<string, unknown>): Response =>
  jsonResponse(200, {
    sessionId: 'session-helper-test-one',
    reply: 'I asked the evaluation agent to look at the comparison.',
    citations: [],
    uiActions: [],
    disclosure: 'AI',
    correlationId: CORRELATION_ID,
    ...over,
  });

const runningView = (): Response =>
  jsonResponse(200, {
    requestId: 'req-001',
    projectId: PROJECT,
    comparisonId: 'cmp-001',
    goal: null,
    locale: 'en-US',
    status: 'RUNNING',
    correlationId: CORRELATION_ID,
    createdAt: '2026-11-01T10:00:00Z',
  });

async function ask(reply: () => Response): Promise<void> {
  const s = renderScreen(
    <HelperBridgeProvider bridge={createHelperBridge()}>
      <HelperWidgetMount projectId={PROJECT} />
    </HelperBridgeProvider>,
    {
      responder: createRouter({
        'POST /projects/:projectId/ai/helper/chat': reply,
        'GET /projects/:projectId/ai/evaluation-requests/:requestId': runningView,
      }),
      locale: 'en-US',
      role: 'simtj-scenario-admin',
    },
  );
  act(() => {
    s.writer.addVisibleProjects([PROJECT]);
    s.writer.setActiveProject(PROJECT);
  });
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Spín' }));
  const input = screen.getAllByRole('textbox').at(-1) as HTMLElement;
  await user.type(input, 'evaluate this comparison{Enter}');
  await screen.findByText('I asked the evaluation agent to look at the comparison.');
}

describe('Delegation card in the chat', () => {
  it('draws the card with the inputs and the polled status when the reply carries a delegation', async () => {
    await ask(() => chatReply({ uiActions: [SHOW], delegation: DELEGATION }));
    const card = await screen.findByRole('group', { name: 'Evaluation request' });
    expect(card.textContent).toContain('Comparison: cmp-001');
    await screen.findByText('Working on it. This can take a few minutes.');
  });

  it('draws the card from the showDelegation action alone, without inputs', async () => {
    await ask(() => chatReply({ uiActions: [SHOW] }));
    const card = await screen.findByRole('group', { name: 'Evaluation request' });
    expect(card.textContent).not.toContain('What was requested');
    await screen.findByText('Working on it. This can take a few minutes.');
  });

  it('draws no card for a plain reply (flag off)', async () => {
    await ask(() => chatReply({}));
    await screen.findByText('I asked the evaluation agent to look at the comparison.');
    expect(screen.queryByRole('group', { name: 'Evaluation request' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Planning request' })).toBeNull();
  });
});
