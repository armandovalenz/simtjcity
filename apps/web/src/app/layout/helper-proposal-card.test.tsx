// Tests for the Helper proposal card (Requirement 17, tasks 20.1 to 20.5): the card in the Spín
// chat, driven through the HelperBridge proposal port. The port is a labeled FAKE of the editor
// adapter (task 19); no approval endpoint is called here and nothing claims it was.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { jsonResponse } from '../../shared/api/testing';
import { installEventBus } from '../../shared/events/use-bus';
import {
  HelperBridgeProvider,
  createHelperBridge,
  type HelperBridge,
  type HelperProposalAvailability,
  type HelperProposalOutcome,
  type HelperProposalPort,
  type HelperReviewAction,
} from '../../shared/helper/helper-bridge';
import { HelperWidgetMount } from '../../shared/helper/HelperWidgetMount';
import { installSessionReader } from '../../shared/session/active-session';
import { CORRELATION_ID, createRouter, polyfillDialog, renderScreen } from '../testing';

const PROJECT = 'prj-1';

const REVIEW = {
  type: 'reviewScenarioProposal',
  proposalId: 'prop-001',
  candidateId: 'cand-001',
  scenarioId: 'scn-001',
  sourceScenarioVersionId: 'v000001',
  networkRevisionId: 'net-001',
  operations: [
    { opId: 'op-001', type: 'REVERSE_DIRECTION', edgeId: 'e1' },
    {
      opId: 'op-002',
      type: 'SET_SIGNAL_PHASE',
      junctionId: 'j1',
      phaseId: 'p1',
      durationSeconds: 100,
    },
    {
      opId: 'op-003',
      type: 'UPSERT_TRANSIT_ROUTE',
      routeId: 'r1',
      mode: 'BUS',
      stopIds: ['s1', 's2'],
      headwayMinutes: 10,
    },
    { opId: 'op-004', type: 'ADD_TRAFFIC_SIGNAL', junctionId: 'j2' },
    { opId: 'op-005', type: 'REMOVE_TRAFFIC_SIGNAL', junctionId: 'j3' },
  ],
  rationale: 'A longer green phase moves more cars through the intersection.',
  assumptions: ['Demand holds steady during the peak hour.'],
  risks: ['Cross traffic waits longer.'],
  computedChange: [
    { opId: 'op-002', field: 'phaseDurationSeconds', before: 35, after: 100, delta: 65 },
    { opId: 'op-002', field: 'cycleSeconds', before: 90, after: 155, delta: 65 },
  ],
  requiresUserApproval: true,
  validated: true,
  simulated: false,
} as const;

beforeEach(polyfillDialog);
afterEach(() => {
  cleanup();
  installSessionReader(null);
  installEventBus(null);
});

function chatReply(over: Record<string, unknown> = {}): Response {
  return jsonResponse(200, {
    sessionId: 'session-helper-test-one',
    reply: 'Here is a suggestion.',
    citations: [],
    uiActions: [REVIEW],
    disclosure: 'AI',
    correlationId: CORRELATION_ID,
    ...over,
  });
}

/** The fake port: spies are properties, so reading them is not an unbound method. */
interface FakePort extends HelperProposalPort {
  availabilityNow: HelperProposalAvailability;
  setAvailability: (a: HelperProposalAvailability) => void;
  readonly acceptSpy: Mock<(card: HelperReviewAction) => Promise<HelperProposalOutcome>>;
  readonly rejectSpy: Mock<(card: HelperReviewAction) => Promise<HelperProposalOutcome>>;
  readonly previewSpy: Mock<(card: HelperReviewAction) => void>;
  readonly clearPreviewSpy: Mock<(id: string) => void>;
}

/** A LABELED FAKE of the editor adapter (task 19): records calls, answers as configured. */
function fakePort(initial: HelperProposalAvailability = 'READY'): FakePort {
  const listeners = new Set<() => void>();
  const acceptSpy = vi.fn<(card: HelperReviewAction) => Promise<HelperProposalOutcome>>(() =>
    Promise.resolve({ kind: 'ACCEPTED', scenarioVersionId: 'v000002', href: '/editor/v000002' }),
  );
  const rejectSpy = vi.fn<(card: HelperReviewAction) => Promise<HelperProposalOutcome>>(() =>
    Promise.resolve({ kind: 'REJECTED' }),
  );
  const previewSpy = vi.fn<(card: HelperReviewAction) => void>();
  const clearPreviewSpy = vi.fn<(id: string) => void>();
  const self: FakePort = {
    availabilityNow: initial,
    availability: () => self.availabilityNow,
    preview: (c) => {
      previewSpy(c);
    },
    clearPreview: (id) => {
      clearPreviewSpy(id);
    },
    accept: (c) => acceptSpy(c),
    reject: (c) => rejectSpy(c),
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    setAvailability: (a) => {
      self.availabilityNow = a;
      for (const l of [...listeners]) l();
    },
    acceptSpy,
    rejectSpy,
    previewSpy,
    clearPreviewSpy,
  };
  return self;
}

function mount(
  o: {
    bridge?: HelperBridge;
    locale?: 'en-US' | 'es-MX';
    reply?: () => Response;
  } = {},
): HelperBridge {
  const bridge = o.bridge ?? createHelperBridge();
  const s = renderScreen(
    <HelperBridgeProvider bridge={bridge}>
      <HelperWidgetMount projectId={PROJECT} />
    </HelperBridgeProvider>,
    {
      responder: createRouter({
        'POST /projects/:projectId/ai/helper/chat': () => (o.reply ?? chatReply)(),
      }),
      locale: o.locale ?? 'en-US',
      role: 'simtj-scenario-admin',
    },
  );
  act(() => {
    s.writer.addVisibleProjects([PROJECT]);
    s.writer.setActiveProject(PROJECT);
  });
  return bridge;
}

async function askForCard(name = 'Spín'): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name }));
  const input = screen.getAllByRole('textbox').at(-1) as HTMLElement;
  await user.type(input, 'make the signal longer{Enter}');
  await screen.findByRole('group', { name: /suggested change|cambio sugerido/i });
  return user;
}

// The default mount has no editor; these helpers register a fake port first.
let sharedBridge: HelperBridge | null = null;
let sharedPort: FakePort | null = null;
function bridgeWith(availability: HelperProposalAvailability = 'READY'): void {
  cleanup();
  sharedBridge = createHelperBridge();
  sharedPort = fakePort(availability);
  sharedBridge.registerProposalPort(sharedPort);
  mount({ bridge: sharedBridge });
}
const port = (): FakePort => {
  if (sharedPort === null) throw new Error('no port');
  return sharedPort;
};

const card = (): HTMLElement => screen.getByRole('group', { name: 'Suggested change' });

describe('Proposal_Card content (17.15 to 17.18)', () => {
  it('shows each change in plain words, the reason, synthetic demand and the not-simulated notice, and no metric', async () => {
    mount();
    await askForCard();
    const c = card();
    expect(within(c).getByText('AI-suggested')).toBeTruthy();
    expect(within(c).getByText('Reverse the direction of road segment e1.')).toBeTruthy();
    expect(
      within(c).getByText(
        'Change the duration of phase p1 of the signal at intersection j1 from 35 s to 100 s.',
      ),
    ).toBeTruthy();
    expect(
      within(c).getByText(/transit route r1 with 2 stops and a headway of 10 min/),
    ).toBeTruthy();
    expect(within(c).getByText('Add a traffic signal at intersection j2.')).toBeTruthy();
    expect(within(c).getByText('Remove the traffic signal at intersection j3.')).toBeTruthy();
    expect(within(c).getByText('Signal cycle total: from 90 s to 155 s.')).toBeTruthy();
    expect(within(c).getByText(REVIEW.rationale)).toBeTruthy();
    expect(within(c).getByText('Demand holds steady during the peak hour.')).toBeTruthy();
    expect(within(c).getByText('Demand is synthetic. It is not observed traffic.')).toBeTruthy();
    expect(within(c).getByText('Cross traffic waits longer.')).toBeTruthy();
    expect(within(c).getByText('Not simulated. No predicted results.')).toBeTruthy();
    expect(within(c).getByText(/Reloading the page removes it/)).toBeTruthy();
    expect(c.textContent).not.toMatch(/\b(edge|junction)s?\b/i);
    expect(c.textContent).not.toMatch(/meanTravelTime|throughput|%/);
  });

  it('names no "before" value when there is no computed change', async () => {
    mount({
      reply: () => chatReply({ uiActions: [{ ...REVIEW, computedChange: undefined }] }),
    });
    await askForCard();
    expect(
      within(card()).getByText(
        'Set the duration of phase p1 of the signal at intersection j1 to 100 s.',
      ),
    ).toBeTruthy();
    expect(within(card()).queryByText(/Signal cycle total/)).toBeNull();
  });

  it('offers Show on map, Accept and Reject in that order', async () => {
    bridgeWith();
    await askForCard();
    const names = within(card())
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(names).toEqual(['Show on map', 'Accept', 'Reject']);
  });
});

describe('without an editor (17.27)', () => {
  it('shows NO_EDITOR, disables Accept and Reject, names the editor, and calls nothing', async () => {
    const bridge = mount();
    await askForCard();
    expect(card().getAttribute('data-proposal-state')).toBe('NO_EDITOR');
    expect(within(card()).getByRole('button', { name: 'Accept' })).toHaveProperty('disabled', true);
    expect(within(card()).getByRole('button', { name: 'Reject' })).toHaveProperty('disabled', true);
    expect(within(card()).getByRole('status').textContent).toMatch(
      /Open the scenario in the editor/,
    );
    expect(bridge.proposalPort()).toBeNull();
  });

  it('switches to PROPOSED when an editor registers its port later, and back when it leaves', async () => {
    const bridge = mount();
    await askForCard();
    const p = fakePort();
    let off = (): void => undefined;
    act(() => {
      off = bridge.registerProposalPort(p);
    });
    expect(card().getAttribute('data-proposal-state')).toBe('PROPOSED');
    expect(within(card()).getByRole('button', { name: 'Accept' })).toHaveProperty(
      'disabled',
      false,
    );
    act(off);
    expect(card().getAttribute('data-proposal-state')).toBe('NO_EDITOR');
  });
});

describe('Open in editor (NO_EDITOR only)', () => {
  const OPEN = 'Open in editor at version v000001';
  const axeViolations = async (): Promise<string[]> =>
    (
      await axe.run(document.body, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        rules: { 'color-contrast': { enabled: false } },
      })
    ).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);

  it('links to the editor at the card scenario and source version, inside the status text', async () => {
    mount();
    await askForCard();
    const link = within(card()).getByRole('link', { name: OPEN });
    expect(link.textContent).toBe('Open in editor');
    expect(link.getAttribute('href')).toBe(
      `/projects/${PROJECT}/editor?scenarioId=scn-001&versionId=v000001`,
    );
    expect(within(card()).getByRole('status').contains(link)).toBe(true);
    expect(within(card()).getAllByRole('link')).toHaveLength(1);
  });
  it('has no axe violation in the NO_EDITOR state', async () => {
    mount();
    await askForCard();
    expect(card().getAttribute('data-proposal-state')).toBe('NO_EDITOR');
    expect(await axeViolations()).toEqual([]);
  });
  it('is gone once an editor registers its port, and back when the editor leaves', async () => {
    const bridge = mount();
    await askForCard();
    let off = (): void => undefined;
    act(() => {
      off = bridge.registerProposalPort(fakePort());
    });
    expect(card().getAttribute('data-proposal-state')).toBe('PROPOSED');
    expect(within(card()).queryByRole('link')).toBeNull();
    act(off);
    expect(card().getAttribute('data-proposal-state')).toBe('NO_EDITOR');
    expect(within(card()).getByRole('link', { name: OPEN })).toBeTruthy();
  });
  it.each(['READY', 'STALE', 'NOT_ALLOWED'] as const)(
    'is not offered when the editor reports %s',
    async (availability) => {
      bridgeWith(availability);
      await askForCard();
      expect(card().getAttribute('data-proposal-state')).not.toBe('NO_EDITOR');
      expect(within(card()).queryByRole('link', { name: /Open in editor/ })).toBeNull();
    },
  );
  it('is not offered after the card is accepted (only the new version link shows)', async () => {
    bridgeWith();
    const user = await askForCard();
    await user.click(within(card()).getByRole('button', { name: 'Accept' }));
    await waitFor(() => {
      expect(card().getAttribute('data-proposal-state')).toBe('ACCEPTED');
    });
    expect(
      within(card())
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(['Open version v000002 in the editor']);
  });
  it('reads in Spanish', async () => {
    mount({ locale: 'es-MX' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Spín' }));
    await user.type(screen.getByLabelText('Mensaje a Spín'), 'invierte e1{Enter}');
    const c = await screen.findByRole('group', { name: 'Cambio sugerido' });
    const link = within(c).getByRole('link', {
      name: 'Abrir en el editor en la versión v000001',
    });
    expect(link.textContent).toBe('Abrir en el editor');
  });
});
describe('with an editor port', () => {
  it('previews a card on arrival, and again on Show on map', async () => {
    bridgeWith();
    const user = await askForCard();
    expect(port().previewSpy).toHaveBeenCalledTimes(1);
    await user.click(within(card()).getByRole('button', { name: 'Show on map' }));
    expect(port().previewSpy).toHaveBeenCalledTimes(2);
    expect(within(card()).getByRole('status').textContent).toMatch(/Showing this suggestion/);
  });

  it('accepts through the port only, then shows the new version link, the repeated notice, and clears the preview', async () => {
    bridgeWith();
    const user = await askForCard();
    await user.click(within(card()).getByRole('button', { name: 'Accept' }));
    await waitFor(() => {
      expect(card().getAttribute('data-proposal-state')).toBe('ACCEPTED');
    });
    expect(port().acceptSpy).toHaveBeenCalledTimes(1);
    expect(port().rejectSpy).not.toHaveBeenCalled();
    expect(
      within(card()).getByRole('link', { name: 'Open version v000002 in the editor' }),
    ).toBeTruthy();
    expect(
      within(card()).getByText('Not simulated. Run the simulation to see results.'),
    ).toBeTruthy();
    expect(within(card()).queryByRole('button')).toBeNull();
    expect(port().clearPreviewSpy).toHaveBeenCalledWith('prop-001');
    // Focus moved to the outcome text (17.47).
    expect(document.activeElement).toBe(within(card()).getByRole('status'));
  });

  it('keeps the accepted state when the panel is closed and opened again', async () => {
    bridgeWith();
    const user = await askForCard();
    await user.click(within(card()).getByRole('button', { name: 'Accept' }));
    await waitFor(() => {
      expect(card().getAttribute('data-proposal-state')).toBe('ACCEPTED');
    });
    await user.click(screen.getByRole('button', { name: 'Close Spín' }));
    await user.click(screen.getByRole('button', { name: 'Spín' }));
    expect(card().getAttribute('data-proposal-state')).toBe('ACCEPTED');
    expect(port().acceptSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects through the port, shows REJECTED and offers nothing further', async () => {
    bridgeWith();
    const user = await askForCard();
    await user.click(within(card()).getByRole('button', { name: 'Reject' }));
    await waitFor(() => {
      expect(card().getAttribute('data-proposal-state')).toBe('REJECTED');
    });
    expect(port().rejectSpy).toHaveBeenCalledTimes(1);
    expect(port().acceptSpy).not.toHaveBeenCalled();
    expect(within(card()).queryByRole('button')).toBeNull();
    expect(within(card()).getByRole('status').textContent).toMatch(/Rejected\. Nothing was saved/);
    expect(port().clearPreviewSpy).toHaveBeenCalledWith('prop-001');
  });

  it('changes nothing when the user declines the editor confirmation (CANCELLED)', async () => {
    bridgeWith();
    port().acceptSpy.mockResolvedValueOnce({ kind: 'CANCELLED' });
    const user = await askForCard();
    await user.click(within(card()).getByRole('button', { name: 'Accept' }));
    await waitFor(() => {
      expect(port().acceptSpy).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(card().getAttribute('data-proposal-state')).toBe('PROPOSED');
    });
    expect(within(card()).getByRole('button', { name: 'Accept' })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('shows STALE when the head differs: Accept disabled, Reject stays, and says why', async () => {
    bridgeWith('STALE');
    const user = await askForCard();
    expect(card().getAttribute('data-proposal-state')).toBe('STALE');
    expect(within(card()).getByRole('button', { name: 'Accept' })).toHaveProperty('disabled', true);
    expect(within(card()).getByRole('button', { name: 'Reject' })).toHaveProperty(
      'disabled',
      false,
    );
    expect(within(card()).getByRole('status').textContent).toMatch(/scenario changed/);
    await user.click(within(card()).getByRole('button', { name: 'Reject' }));
    await waitFor(() => {
      expect(card().getAttribute('data-proposal-state')).toBe('REJECTED');
    });
  });

  it('turns STALE after a VERSION_CONFLICT-style outcome and when the editor reloads its head', async () => {
    bridgeWith();
    port().acceptSpy.mockResolvedValueOnce({ kind: 'STALE' });
    const user = await askForCard();
    await user.click(within(card()).getByRole('button', { name: 'Accept' }));
    await waitFor(() => {
      expect(card().getAttribute('data-proposal-state')).toBe('STALE');
    });
    expect(within(card()).getByRole('button', { name: 'Accept' })).toHaveProperty('disabled', true);
  });

  it('renders NOT_ALLOWED with no controls (17.45)', async () => {
    bridgeWith('NOT_ALLOWED');
    await askForCard();
    expect(card().getAttribute('data-proposal-state')).toBe('NOT_ALLOWED');
    expect(within(card()).queryByRole('button')).toBeNull();
    expect(within(card()).getByRole('status').textContent).toMatch(/role can't accept or reject/);
  });

  it('shows a retryable failure honestly and retries with the same call', async () => {
    bridgeWith();
    port().acceptSpy.mockResolvedValueOnce({
      kind: 'FAILED',
      code: 'SERVICE_UNAVAILABLE',
      retryable: true,
      messageKey: 'helper.proposal.failedGeneric',
    });
    const user = await askForCard();
    await user.click(within(card()).getByRole('button', { name: 'Accept' }));
    await waitFor(() => {
      expect(card().getAttribute('data-proposal-state')).toBe('FAILED');
    });
    const status = within(card()).getByRole('status').textContent;
    expect(status).toMatch(/This didn't work: The request didn't complete\./);
    expect(status).toMatch(/You can try again\./);
    await user.click(within(card()).getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(card().getAttribute('data-proposal-state')).toBe('ACCEPTED');
    });
    expect(port().acceptSpy).toHaveBeenCalledTimes(2);
  });

  it('treats a rejected promise from the port as a retryable failure', async () => {
    bridgeWith();
    port().acceptSpy.mockRejectedValueOnce(new Error('boom'));
    const user = await askForCard();
    await user.click(within(card()).getByRole('button', { name: 'Accept' }));
    await waitFor(() => {
      expect(card().getAttribute('data-proposal-state')).toBe('FAILED');
    });
    expect(within(card()).getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('ends a non-retryable failure (network rebuilt) with no controls', async () => {
    bridgeWith();
    port().acceptSpy.mockResolvedValueOnce({
      kind: 'FAILED',
      code: 'NETWORK_REVISION_MISMATCH',
      retryable: false,
      messageKey: 'helper.proposal.failedGeneric',
    });
    const user = await askForCard();
    await user.click(within(card()).getByRole('button', { name: 'Accept' }));
    await waitFor(() => {
      expect(card().getAttribute('data-proposal-state')).toBe('FAILED');
    });
    expect(within(card()).queryByRole('button')).toBeNull();
    expect(within(card()).getByRole('status').textContent).toMatch(/can't be used/);
    expect(port().clearPreviewSpy).toHaveBeenCalled();
  });

  it('does not start a second request while one is in flight', async () => {
    bridgeWith();
    let release: (o: HelperProposalOutcome) => void = () => undefined;
    port().acceptSpy.mockReturnValueOnce(
      new Promise<HelperProposalOutcome>((r) => {
        release = r;
      }),
    );
    const user = await askForCard();
    await user.click(within(card()).getByRole('button', { name: 'Accept' }));
    expect(card().getAttribute('data-proposal-state')).toBe('ACCEPTING');
    expect(within(card()).getByRole('button', { name: 'Accept' })).toHaveProperty('disabled', true);
    expect(within(card()).getByRole('button', { name: 'Reject' })).toHaveProperty('disabled', true);
    release({ kind: 'REJECTED' });
    await waitFor(() => {
      expect(card().getAttribute('data-proposal-state')).toBe('REJECTED');
    });
    expect(port().acceptSpy).toHaveBeenCalledTimes(1);
  });

  it('works by keyboard alone: Tab reaches the controls in order and Enter accepts', async () => {
    bridgeWith();
    const user = await askForCard();
    within(card()).getByRole('button', { name: 'Show on map' }).focus();
    await user.tab();
    expect(document.activeElement).toBe(within(card()).getByRole('button', { name: 'Accept' }));
    await user.tab();
    expect(document.activeElement).toBe(within(card()).getByRole('button', { name: 'Reject' }));
    await user.tab({ shift: true });
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(card().getAttribute('data-proposal-state')).toBe('ACCEPTED');
    });
  });

  it('has a polite status region and no axe violation in the PROPOSED and ACCEPTED states', async () => {
    bridgeWith();
    const user = await askForCard();
    expect(within(card()).getByRole('status').getAttribute('aria-live')).toBe('polite');
    const check = async (): Promise<string[]> =>
      (
        await axe.run(document.body, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
          rules: { 'color-contrast': { enabled: false } },
        })
      ).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
    expect(await check()).toEqual([]);
    await user.click(within(card()).getByRole('button', { name: 'Accept' }));
    await waitFor(() => {
      expect(card().getAttribute('data-proposal-state')).toBe('ACCEPTED');
    });
    expect(await check()).toEqual([]);
  });
});

describe('daily limit reply and limitations (20.5, 17.60, 17.63, 17.64)', () => {
  it('renders the API limit reply as an ordinary message: no card, no controls, no client-invented text', async () => {
    const text = 'The daily AI limit is reached. Spín can still answer questions.';
    const bridge = mount({ reply: () => chatReply({ reply: text, uiActions: [] }) });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Spín' }));
    await user.type(screen.getByLabelText('Message to Spín'), 'change the signal{Enter}');
    await screen.findByText(text);
    expect(screen.queryByRole('group', { name: 'Suggested change' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Accept|Reject|Show on map/ })).toBeNull();
    expect(screen.getAllByText(/limit/i)).toHaveLength(1);
    expect(bridge.proposalPort()).toBeNull();
  });

  it('lists the not-saved limitation in the page help', async () => {
    mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Spín' }));
    await user.click(screen.getByRole('button', { name: 'Help for this page' }));
    expect(
      screen.getByText("Suggested-change cards aren't saved. Reloading the page removes them."),
    ).toBeTruthy();
  });
});

describe('Spanish (es-MX)', () => {
  it('shows the card in natural Spanish with tramo de calle and intersección', async () => {
    mount({ locale: 'es-MX' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Spín' }));
    await user.type(screen.getByLabelText('Mensaje a Spín'), 'alarga el semáforo{Enter}');
    const c = await screen.findByRole('group', { name: 'Cambio sugerido' });
    expect(within(c).getByText('Invertir el sentido del tramo de calle e1.')).toBeTruthy();
    expect(within(c).getByText(/de la intersección j1/)).toBeTruthy();
    expect(within(c).getByText('Agregar un semáforo en la intersección j2.')).toBeTruthy();
    expect(within(c).getByText('Quitar el semáforo de la intersección j3.')).toBeTruthy();
    expect(within(c).getByText('No simulado. Sin resultados predichos.')).toBeTruthy();
    expect(within(c).getByText('Sugerido por IA')).toBeTruthy();
    expect(within(c).getByText(/Al recargar la página desaparece/)).toBeTruthy();
    expect(within(c).getByRole('button', { name: 'Aceptar' })).toBeTruthy();
  });
});
