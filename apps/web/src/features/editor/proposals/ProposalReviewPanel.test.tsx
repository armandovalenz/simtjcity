// Task 14.7: component tests for the Proposal_Review_Panel. A scripted Api_Client stands in for the
// planning and approval endpoints (labeled fakes; no product agent runs here). The map is covered
// by the browser suite because jsdom has no WebGL.
import { ROLES, authorize, type Role } from '@simtj/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { must } from '../testing/fixtures';
import {
  ADDING,
  ADDING_2,
  CORRELATION,
  REPLACING,
  SAVED_SOURCE,
  UNKNOWN_EDGE,
  planningScene,
} from '../testing/planning-scene';
import {
  captureAnnouncements,
  errorResult,
  okResult,
  renderEditor,
  type EditorRender,
  type RenderOptions,
} from '../testing/render';

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
});

async function open(o: RenderOptions = {}): Promise<EditorRender> {
  const view = renderEditor({ proposalPanel: true, ...o }, capture.spoken);
  await screen.findByRole('listbox', { name: /road segments and intersections you can edit/i });
  return view;
}

async function askAndPreview(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Ask for AI suggestions' }));
  await user.click(await screen.findByRole('button', { name: 'Preview' }));
}

describe('Feature: 2d-editor Proposal_Review_Panel (Requirements 17.2 to 17.24)', () => {
  it.each(ROLES)(
    '%s sees the panel and "Approve as new version" as the matrix allows',
    async (role: Role) => {
      const canAsk = authorize({
        role,
        permission: 'proposal.request',
        isProjectMember: true,
        isRunCreator: false,
      }).allowed;
      const canApprove = authorize({
        role,
        permission: 'proposal.approve',
        isProjectMember: true,
        isRunCreator: false,
      }).allowed;
      const user = userEvent.setup();
      await open({ role, scene: planningScene([ADDING]) });
      expect(screen.queryByRole('region', { name: 'AI suggestions' }) !== null).toBe(canAsk);
      expect(screen.queryByRole('button', { name: 'Ask for AI suggestions' }) !== null).toBe(
        canAsk,
      );
      if (!canAsk) {
        expect(screen.queryByRole('button', { name: 'Approve as new version' })).toBeNull();
        return;
      }
      await askAndPreview(user);
      expect(screen.queryByRole('button', { name: 'Approve as new version' }) !== null).toBe(
        canApprove,
      );
    },
  );

  it('sends the request with the loaded version and lists rationale, assumptions, risks and direction', async () => {
    const user = userEvent.setup();
    const view = await open({ scene: planningScene([ADDING]) });
    await user.selectOptions(screen.getByLabelText('Goal'), 'reduce_stops');
    await user.type(screen.getByLabelText('Note for the AI (optional)'), 'Keep buses moving');
    await user.click(screen.getByRole('button', { name: 'Ask for AI suggestions' }));
    expect(await screen.findByText('Test rationale.')).toBeTruthy();
    const create = must(view.api.calls.find((c) => c.id === 'planning.create'));
    expect(create.body).toEqual({
      scenarioId: 'scn-test0001',
      areaId: 'area-test0001',
      sourceScenarioVersionId: 'v000001',
      goal: 'reduce_stops',
      locale: 'en-US',
      note: 'Keep buses moving',
    });
    expect(create.idempotencyKey).toMatch(/\S/);
    expect(screen.getByText('Demand is synthetic.')).toBeTruthy();
    expect(screen.getByText('Test risk.')).toBeTruthy();
    expect(
      screen.getByText('Expected direction: mean travel time goes down (not measured)'),
    ).toBeTruthy();
    expect(screen.getByText('AI-suggested, not simulated')).toBeTruthy();
    // Nothing was saved or approved by asking.
    expect(view.api.calls.some((c) => c.id === 'proposals.approve')).toBe(false);
    expect(view.api.calls.some((c) => c.id === 'versions.create')).toBe(false);
  });

  it('a candidate that replaces SET_EDGE_DIRECTION with REVERSE_DIRECTION on one edge shows one replaced operation', async () => {
    const user = userEvent.setup();
    await open({ scene: planningScene([REPLACING], {}, {}, [SAVED_SOURCE]) });
    await askAndPreview(user);
    expect(
      (
        await screen.findAllByText(
          'This version keeps 0 of your saved changes, replaces 1 and adds 1 AI-suggested changes.',
        )
      ).length,
    ).toBeGreaterThan(0);
  });

  it('the confirmation dialog shows the merge summary and the merged operation count', async () => {
    const user = userEvent.setup();
    await open({ scene: planningScene([ADDING, ADDING_2]) });
    await askAndPreview(user);
    const text =
      'This version keeps 0 of your saved changes, replaces 1 and adds 2 AI-suggested changes.';
    expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Approve as new version' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Approve as new version?' });
    expect(within(dialog).getByText(text)).toBeTruthy();
    expect(
      within(dialog).getByText(/with 2 changes becomes a new version after v000001/),
    ).toBeTruthy();
  });

  it('approving sends one request with expectedHeadVersionId and an Idempotency-Key, then announces', async () => {
    const user = userEvent.setup();
    const view = await open({ scene: planningScene([ADDING]) });
    await askAndPreview(user);
    await user.click(screen.getByRole('button', { name: 'Approve as new version' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Approve as new version?' });
    // "Cancel" is focused by default (17.16).
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(view.api.calls.some((c) => c.id === 'proposals.approve')).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() => {
      expect(capture.spoken).toContain('Approved as version v000002.');
    });
    const approvals = view.api.calls.filter((c) => c.id === 'proposals.approve');
    expect(approvals).toHaveLength(1);
    expect(must(approvals[0]).body).toEqual({ expectedHeadVersionId: 'v000001' });
    expect(must(approvals[0]).params).toMatchObject({
      proposalId: 'prop-test0001',
      candidateId: 'c1',
    });
    expect(must(approvals[0]).idempotencyKey).toMatch(/\S/);
    expect(screen.queryByRole('button', { name: 'Close preview' })).toBeNull();
  });

  it('Cancel in the dialog sends nothing and returns focus to "Approve as new version"', async () => {
    const user = userEvent.setup();
    const view = await open({ scene: planningScene([ADDING]) });
    await askAndPreview(user);
    const approve = screen.getByRole('button', { name: 'Approve as new version' });
    await user.click(approve);
    const dialog = await screen.findByRole('alertdialog', { name: 'Approve as new version?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(view.api.calls.some((c) => c.id === 'proposals.approve')).toBe(false);
    expect(document.activeElement).toBe(approve);
  });

  it('disables "Approve as new version" with the error count when the preview has errors', async () => {
    const user = userEvent.setup();
    await open({ scene: planningScene([UNKNOWN_EDGE]) });
    await askAndPreview(user);
    const approve = screen.getByRole('button', { name: 'Approve as new version' });
    expect(approve.matches(':disabled')).toBe(true);
    expect(screen.getByText('This suggestion has 1 errors and cannot be approved.')).toBeTruthy();
    // The same checks as the user's own edits are listed (17.8).
    expect(screen.getByRole('heading', { name: 'Checks on the merged version' })).toBeTruthy();
  });

  it('disables "Approve as new version" for a candidate made for a different network', async () => {
    const user = userEvent.setup();
    await open({ scene: planningScene([ADDING], { baseNetworkRevisionId: 'net-other-0002' }) });
    await askAndPreview(user);
    expect(
      screen.getByRole('button', { name: 'Approve as new version' }).matches(':disabled'),
    ).toBe(true);
    expect(screen.getByText('This suggestion was made for a different network.')).toBeTruthy();
  });

  it('no editing control and no "Apply changes" while a preview is open; closing restores them', async () => {
    const user = userEvent.setup();
    await open({ scene: planningScene([ADDING]) });
    expect(screen.queryByRole('button', { name: 'Apply changes' })).not.toBeNull();
    await askAndPreview(user);
    expect(screen.queryByRole('button', { name: 'Apply changes' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New bus route' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(screen.queryByRole('button', { name: 'Apply changes' })).not.toBeNull();
  });

  it.each([
    ['FORBIDDEN', 403],
    ['VALIDATION_ERROR', 400],
    ['NOT_FOUND', 404],
    ['VERSION_CONFLICT', 409],
  ] as const)(
    'an approval %s (%i) keeps the preview, loads no version and shows the reference',
    async (code, status) => {
      const user = userEvent.setup();
      const view = await open({
        scene: planningScene(
          [ADDING],
          {},
          { override: { 'proposals.approve': () => errorResult(code, { status }) } },
        ),
      });
      await askAndPreview(user);
      await user.click(screen.getByRole('button', { name: 'Approve as new version' }));
      await user.click(
        within(
          await screen.findByRole('alertdialog', { name: 'Approve as new version?' }),
        ).getByRole('button', { name: 'Approve' }),
      );
      expect(await screen.findByText(/Reference:/)).toBeTruthy();
      expect(screen.queryByText('server text that must never be shown')).toBeNull();
      expect(screen.getByRole('button', { name: 'Close preview' })).toBeTruthy();
      expect(capture.spoken.some((s) => s.startsWith('Approved as version'))).toBe(false);
      expect(
        view.api.calls.filter(
          (c) => c.id === 'versions.get' && c.params?.['versionId'] === 'v000002',
        ),
      ).toHaveLength(0);
      expect(screen.queryByRole('button', { name: 'Reload latest version' }) !== null).toBe(
        code === 'VERSION_CONFLICT',
      );
    },
  );

  it('a failed planning request shows the error with its reference and no candidate', async () => {
    const user = userEvent.setup();
    await open({
      scene: planningScene(
        [ADDING],
        {},
        {
          override: {
            'planning.create': () => errorResult('SERVICE_UNAVAILABLE', { status: 503 }),
          },
        },
      ),
    });
    await user.click(screen.getByRole('button', { name: 'Ask for AI suggestions' }));
    expect(await screen.findByText(/Reference:/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
  });

  it('a request that ends FAILED shows the failure and no candidate', async () => {
    const user = userEvent.setup();
    await open({
      scene: planningScene(
        [ADDING],
        {},
        {
          override: {
            'planning.get': () =>
              okResult({
                requestId: 'req-test0001',
                projectId: 'prj-test0001',
                scenarioId: 'scn-test0001',
                sourceScenarioVersionId: 'v000001',
                goal: 'reduce_travel_time',
                locale: 'en-US',
                status: 'FAILED',
                correlationId: CORRELATION,
                createdAt: '2026-10-30T20:00:00Z',
                failure: {
                  code: 'SERVICE_UNAVAILABLE',
                  message: 'server text that must never be shown',
                  correlationId: CORRELATION,
                  retryable: true,
                },
              }),
          },
        },
      ),
    });
    await user.click(screen.getByRole('button', { name: 'Ask for AI suggestions' }));
    expect(await screen.findByText(/Reference:/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
    expect(screen.queryByText('server text that must never be shown')).toBeNull();
  });

  it('logs no goal, note, rationale, assumption or risk text', async () => {
    const user = userEvent.setup();
    const view = await open({ scene: planningScene([ADDING]) });
    await user.type(screen.getByLabelText('Note for the AI (optional)'), 'secret note text');
    await askAndPreview(user);
    const logged = JSON.stringify(view.logger.entries);
    for (const text of [
      'secret note text',
      'Test rationale.',
      'Demand is synthetic.',
      'Test risk.',
    ]) {
      expect(logged).not.toContain(text);
    }
  });
});
