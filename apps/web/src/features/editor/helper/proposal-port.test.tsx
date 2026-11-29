// Task 19.3: the editor's Helper_Proposal_Port under the shell's real HelperBridge, against the
// scripted Api_Client (a labeled fake: no live API, no product agent). The map is not rendered
// (jsdom has no WebGL); preview is checked through the editor state.
import { ROLES, authorize, type Role } from '@simtj/contracts';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createHelperBridge,
  type HelperBridge,
  type HelperProposalOutcome,
  type HelperProposalPort,
  type HelperReviewAction,
} from '../../../shared/helper';
import { useDispatch, useEditorState } from '../session/store';
import type { EditorState } from '../session/editor-state';
import { NET_ID, PROJECT_ID, SCENARIO_ID, must, scenarioVersion } from '../testing/fixtures';
import {
  captureAnnouncements,
  errorResult,
  okResult,
  renderEditor,
  type EditorRender,
  type RenderOptions,
  type Responder,
} from '../testing/render';
import { helperIdempotencyKey } from './proposal-port-logic';

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
});

const CARD: HelperReviewAction = {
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
};

let latest: EditorState | null = null;
let send: ReturnType<typeof useDispatch> | null = null;
function Probe(): null {
  latest = useEditorState();
  send = useDispatch();
  return null;
}

interface Opened {
  readonly view: EditorRender;
  readonly bridge: HelperBridge;
  readonly port: HelperProposalPort;
}
async function open(
  override: Record<string, Responder> = {},
  o: RenderOptions = {},
): Promise<Opened> {
  const bridge = createHelperBridge();
  const view = renderEditor(
    {
      ...o,
      helperBridge: bridge,
      mapChildren: <Probe />,
      scene: {
        ...o.scene,
        override: {
          'proposals.approve': () => okResult(scenarioVersion('v000002', 1), 201),
          'proposals.reject': () =>
            okResult({
              proposalId: CARD.proposalId,
              candidateId: CARD.candidateId,
              decision: 'REJECTED',
              decidedAt: '2026-11-28T20:00:00Z',
              correlationId: '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f',
            }),
          ...override,
        },
      },
    },
    capture.spoken,
  );
  await screen.findByRole('listbox', { name: /road segments and intersections you can edit/i });
  const port = must(bridge.proposalPort());
  return { view, bridge, port };
}

/** Makes the session dirty the way a user edit does. */
function makeDirty(): void {
  act(() => {
    must(send)({ type: 'edit', action: { kind: 'reverseDirection', edgeId: 'L' } });
  });
}
const calls = (view: EditorRender, id: string): EditorRender['api']['calls'] =>
  view.api.calls.filter((c) => c.id === id);
const failed = (
  outcome: HelperProposalOutcome,
): Extract<HelperProposalOutcome, { kind: 'FAILED' }> => {
  if (outcome.kind !== 'FAILED') throw new Error(`expected FAILED, got ${outcome.kind}`);
  return outcome;
};

describe('Feature: ai-planning-agent Helper_Proposal_Port availability (Requirement 17.39, 17.44)', () => {
  it('registers on the bridge while the editor is mounted and drops on unmount', async () => {
    const { view, bridge } = await open();
    expect(bridge.proposalPort()).not.toBeNull();
    view.unmount();
    expect(bridge.proposalPort()).toBeNull();
  });

  it('is READY for the displayed head, STALE for another version, scenario or network', async () => {
    const { port } = await open();
    await waitFor(() => {
      expect(port.availability(CARD)).toBe('READY');
    });
    expect(port.availability({ ...CARD, sourceScenarioVersionId: 'v000007' })).toBe('STALE');
    expect(port.availability({ ...CARD, scenarioId: 'scn-other0001' })).toBe('STALE');
    expect(port.availability({ ...CARD, networkRevisionId: 'net-other-0001' })).toBe('STALE');
  });

  it.each(ROLES)(
    '%s: NOT_ALLOWED exactly when the role lacks proposal.approve',
    async (role: Role) => {
      const { port } = await open({}, { role });
      await waitFor(() => {
        expect(latest?.load.kind).toBe('ready');
      });
      const { allowed } = authorize({
        role,
        permission: 'proposal.approve',
        isProjectMember: true,
        isRunCreator: false,
      });
      expect(port.availability(CARD)).toBe(allowed ? 'READY' : 'NOT_ALLOWED');
    },
  );

  it('notifies subscribers when the head moves, and not after unsubscribe', async () => {
    const { port } = await open();
    await waitFor(() => {
      expect(port.availability(CARD)).toBe('READY');
    });
    const listener = vi.fn();
    const off = port.subscribe(listener);
    expect((await port.accept(CARD)).kind).toBe('ACCEPTED');
    await waitFor(() => {
      expect(listener).toHaveBeenCalled();
    });
    expect(port.availability(CARD)).toBe('STALE');
    off();
    listener.mockClear();
    act(() => {
      must(send)({ type: 'helperHeadReloadRequested' });
    });
    await screen.findByRole('listbox');
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('Feature: ai-planning-agent Helper_Proposal_Port preview (Requirement 17.25, 17.26, 17.38)', () => {
  it('previews through the editor preview, then clears it, without touching the session', async () => {
    const { port } = await open();
    await waitFor(() => {
      expect(port.availability(CARD)).toBe('READY');
    });
    act(() => {
      port.preview(CARD);
    });
    expect(latest?.preview?.proposal.origin).toBe('HELPER_CHAT');
    // A Helper proposal has no goal: nothing in the editor needs one (Requirement 17.55, 17.56).
    expect(latest?.preview?.proposal.goal).toBeUndefined();
    expect(latest?.preview?.candidateOpIds.has('op-h1')).toBe(true);
    expect(latest?.preview?.patchSet.operations).toHaveLength(1);
    expect(latest?.working?.operations).toHaveLength(0);
    act(() => {
      port.clearPreview(CARD.proposalId);
    });
    expect(latest?.preview).toBeNull();
    expect(latest?.working?.operations).toHaveLength(0);
  });

  it('shows nothing for a stale card and never replaces a panel preview', async () => {
    const { port } = await open();
    await waitFor(() => {
      expect(port.availability(CARD)).toBe('READY');
    });
    act(() => {
      port.preview({ ...CARD, sourceScenarioVersionId: 'v000007' });
    });
    expect(latest?.preview).toBeNull();
    act(() => {
      port.clearPreview('prop-unknown01');
    });
    expect(latest?.preview).toBeNull();
  });

  it('keeps unsaved edits when a preview opens and closes', async () => {
    const { port } = await open();
    makeDirty();
    act(() => {
      port.preview(CARD);
    });
    expect(latest?.preview).not.toBeNull();
    act(() => {
      port.clearPreview(CARD.proposalId);
    });
    expect(latest?.working?.operations).toHaveLength(1);
  });
});

describe('Feature: ai-planning-agent Helper_Proposal_Port accept (Requirement 17.28 to 17.33)', () => {
  it('happy path: one approve call with expectedHeadVersionId and the derived key, then the new head', async () => {
    const { view, port } = await open();
    act(() => {
      port.preview(CARD);
    });
    const outcome = await port.accept(CARD);
    expect(outcome).toMatchObject({ kind: 'ACCEPTED', scenarioVersionId: 'v000002' });
    expect(outcome.kind === 'ACCEPTED' && outcome.href).toBe(
      `/projects/${PROJECT_ID}/editor?scenarioId=${SCENARIO_ID}&versionId=v000002`,
    );
    const approvals = calls(view, 'proposals.approve');
    expect(approvals).toHaveLength(1);
    const call = must(approvals[0]);
    expect(call.body).toEqual({ expectedHeadVersionId: 'v000001' });
    expect(call.params).toMatchObject({ proposalId: 'prop-test0001', candidateId: 'c1' });
    expect(call.idempotencyKey).toBe(helperIdempotencyKey('accept', CARD, 'v000001'));
    // The editor shows the new head, and the preview is gone.
    await waitFor(() => {
      expect(latest?.version?.version.versionId).toBe('v000002');
    });
    expect(latest?.preview).toBeNull();
    expect(latest?.working?.operations.map((op) => op.opId)).toContain('op-h1');
    expect(capture.spoken).toContain('Approved as version v000002.');
  });

  it('asks before discarding unsaved changes, and a decline sends nothing (CANCELLED)', async () => {
    const user = userEvent.setup();
    const { view, port } = await open();
    makeDirty();
    const pending = port.accept(CARD);
    const dialog = await screen.findByRole('alertdialog', { name: 'Approve as new version?' });
    expect(within(dialog).getByText(/unsaved changes/i)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await pending).toEqual({ kind: 'CANCELLED' });
    expect(calls(view, 'proposals.approve')).toHaveLength(0);
    expect(latest?.working?.operations).toHaveLength(1);
  });

  it('keyboard only: Tab to Approve and Enter accepts; Escape declines', async () => {
    const user = userEvent.setup();
    const { view, port } = await open();
    makeDirty();

    const declined = port.accept(CARD);
    const first = await screen.findByRole('alertdialog', { name: 'Approve as new version?' });
    // The safe button has focus first (Requirement 17.16 of the editor).
    expect(document.activeElement).toBe(within(first).getByRole('button', { name: 'Cancel' }));
    await user.keyboard('{Escape}');
    expect(await declined).toEqual({ kind: 'CANCELLED' });
    expect(calls(view, 'proposals.approve')).toHaveLength(0);

    const accepted = port.accept(CARD);
    const dialog = await screen.findByRole('alertdialog', { name: 'Approve as new version?' });
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.tab();
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Approve' }));
    await user.keyboard('{Enter}');
    expect(await accepted).toMatchObject({ kind: 'ACCEPTED', scenarioVersionId: 'v000002' });
    expect(calls(view, 'proposals.approve')).toHaveLength(1);
    // Unsaved changes were discarded by the user's confirmation; the new head is shown.
    await waitFor(() => {
      expect(latest?.version?.version.versionId).toBe('v000002');
    });
  });

  it('asks nothing when the session is clean', async () => {
    const { port } = await open();
    const outcome = await port.accept(CARD);
    expect(outcome.kind).toBe('ACCEPTED');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('a stale card returns STALE without a request', async () => {
    const { view, port } = await open();
    const outcome = await port.accept({ ...CARD, sourceScenarioVersionId: 'v000007' });
    expect(outcome).toEqual({ kind: 'STALE' });
    expect(calls(view, 'proposals.approve')).toHaveLength(0);
  });

  it('a role without proposal.approve gets a terminal FAILED and no request', async () => {
    const { view, port } = await open({}, { role: 'simtj-player' });
    await waitFor(() => {
      expect(latest?.load.kind).toBe('ready');
    });
    const outcome = failed(await port.accept(CARD));
    expect(outcome).toMatchObject({ code: 'FORBIDDEN', retryable: false });
    expect(calls(view, 'proposals.approve')).toHaveLength(0);
  });

  it('VERSION_CONFLICT is STALE and the editor reloads the head without applying the candidate', async () => {
    const { view, port } = await open({
      'proposals.approve': () => errorResult('VERSION_CONFLICT'),
    });
    const before = calls(view, 'scenarios.get').length;
    const outcome = await port.accept(CARD);
    expect(outcome).toEqual({ kind: 'STALE' });
    await waitFor(() => {
      expect(calls(view, 'scenarios.get').length).toBeGreaterThan(before);
    });
    await screen.findByRole('listbox');
    expect(latest?.working?.operations).toHaveLength(0);
  });

  it('NETWORK_REVISION_MISMATCH is a terminal failure that names the network', async () => {
    const { port } = await open({
      'proposals.approve': () => errorResult('NETWORK_REVISION_MISMATCH'),
    });
    expect(failed(await port.accept(CARD))).toEqual({
      kind: 'FAILED',
      code: 'NETWORK_REVISION_MISMATCH',
      retryable: false,
      messageKey: 'errors.NETWORK_REVISION_MISMATCH',
    });
  });

  it.each(['VALIDATION_ERROR', 'UNKNOWN_REFERENCE'] as const)(
    '%s is terminal: no retry, no new version',
    async (code) => {
      const { port } = await open({
        'proposals.approve': () => errorResult(code, { status: 400 }),
      });
      expect(failed(await port.accept(CARD))).toMatchObject({ code, retryable: false });
      expect(latest?.version?.version.versionId).toBe('v000001');
    },
  );

  it('a retry after RATE_LIMITED reuses the same Idempotency-Key and gets the version', async () => {
    let n = 0;
    const { view, port } = await open({
      'proposals.approve': () => {
        n += 1;
        return n === 1
          ? errorResult('RATE_LIMITED', { status: 429, retryable: true })
          : okResult(scenarioVersion('v000002', 1), 201);
      },
    });
    expect(failed(await port.accept(CARD))).toMatchObject({
      code: 'RATE_LIMITED',
      retryable: true,
    });
    expect(await port.accept(CARD)).toMatchObject({
      kind: 'ACCEPTED',
      scenarioVersionId: 'v000002',
    });
    const keys = calls(view, 'proposals.approve').map((c) => c.idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).toBe(helperIdempotencyKey('accept', CARD, 'v000001'));
  });

  it('a request that throws or rejects is a retryable FAILED, never an exception', async () => {
    const { port } = await open({
      'proposals.approve': () => {
        throw new Error('socket closed');
      },
    });
    expect(failed(await port.accept(CARD))).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      retryable: true,
    });
  });
});

describe('Feature: ai-planning-agent Helper_Proposal_Port reject (Requirement 17.35 to 17.38)', () => {
  it('calls the reject endpoint with an empty body and the derived key, then clears the preview', async () => {
    const { view, port } = await open();
    act(() => {
      port.preview(CARD);
    });
    expect(latest?.preview).not.toBeNull();
    expect(await port.reject(CARD)).toEqual({ kind: 'REJECTED' });
    const rejects = calls(view, 'proposals.reject');
    expect(rejects).toHaveLength(1);
    const call = must(rejects[0]);
    expect(call.body).toEqual({});
    expect(call.params).toMatchObject({ proposalId: 'prop-test0001', candidateId: 'c1' });
    expect(call.idempotencyKey).toBe(helperIdempotencyKey('reject', CARD));
    expect(latest?.preview).toBeNull();
    // Nothing else changed: no approval, still the same head.
    expect(calls(view, 'proposals.approve')).toHaveLength(0);
    expect(latest?.version?.version.versionId).toBe('v000001');
  });

  it('a replay sends the same key and returns REJECTED again', async () => {
    const { view, port } = await open();
    expect(await port.reject(CARD)).toEqual({ kind: 'REJECTED' });
    expect(await port.reject(CARD)).toEqual({ kind: 'REJECTED' });
    const keys = calls(view, 'proposals.reject').map((c) => c.idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
  });

  it('works on a stale card and with unsaved changes, without any dialog', async () => {
    const { port } = await open();
    makeDirty();
    expect(await port.reject({ ...CARD, sourceScenarioVersionId: 'v000007' })).toEqual({
      kind: 'REJECTED',
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(latest?.working?.operations).toHaveLength(1);
  });

  it('PROPOSAL_DECIDED (already accepted) is a terminal failure', async () => {
    const { port } = await open({
      'proposals.reject': () => errorResult('PROPOSAL_DECIDED'),
    });
    expect(failed(await port.reject(CARD))).toMatchObject({
      code: 'PROPOSAL_DECIDED',
      retryable: false,
      messageKey: 'errors.PROPOSAL_DECIDED',
    });
  });

  it('a transient failure is retryable with the same key', async () => {
    const { view, port } = await open({
      'proposals.reject': () =>
        errorResult('SERVICE_UNAVAILABLE', { status: 503, retryable: true }),
    });
    expect(failed(await port.reject(CARD))).toMatchObject({ retryable: true });
    await port.reject(CARD);
    const keys = calls(view, 'proposals.reject').map((c) => c.idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
  });

  it('a role without proposal.approve gets a terminal FAILED and no request', async () => {
    const { view, port } = await open({}, { role: 'simtj-scenario-runner' });
    await waitFor(() => {
      expect(latest?.load.kind).toBe('ready');
    });
    expect(failed(await port.reject(CARD))).toMatchObject({ code: 'FORBIDDEN', retryable: false });
    expect(calls(view, 'proposals.reject')).toHaveLength(0);
  });
});
