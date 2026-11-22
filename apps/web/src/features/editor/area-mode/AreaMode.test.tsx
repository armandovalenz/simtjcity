// Task 15.5: Area_Mode and the Create_Scenario_Dialog (Requirements 25.2, 25.3, 25.5, 25.12 to
// 25.15, 25.20). A scripted Api_Client stands in for the server (a labeled fake).
import { ROLES, authorize, type Role } from '@simtj/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AREA_ID,
  DEMAND_ID,
  PROJECT_ID,
  scenario,
  scenarioVersion,
  studyArea,
} from '../testing/fixtures';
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

const REVISIONS = {
  items: [
    {
      demandRevisionId: DEMAND_ID,
      networkRevisionId: 'net-unit-0001',
      zoneSetRevisionId: 'zones-test0001',
      synthetic: true,
      dataLabel: 'SYNTHETIC_DEMAND',
      createdAt: '2026-10-30T20:00:00Z',
    },
  ],
  nextCursor: null,
};

async function openArea(o: RenderOptions = {}): Promise<EditorRender> {
  const view = renderEditor(
    {
      query: `areaId=${AREA_ID}`,
      ...o,
      scene: {
        ...o.scene,
        override: {
          'demandRevisions.list': () => okResult(REVISIONS),
          ...o.scene?.override,
        },
      },
    },
    capture.spoken,
  );
  await screen.findByText('No scenario yet. Create a scenario to plan street changes.');
  return view;
}

const canSave = (role: Role): boolean =>
  authorize({
    role,
    permission: 'scenarioVersion.save',
    isProjectMember: true,
    isRunCreator: false,
  }).allowed;

describe('Feature: 2d-editor Area_Mode (Requirement 25)', () => {
  it.each(ROLES)('%s: "Create scenario" follows scenarioVersion.save', async (role) => {
    await openArea({ role });
    expect(screen.queryByRole('button', { name: 'Options' }) !== null).toBe(canSave(role));
  });

  it.each(ROLES)(
    '%s: Area_Mode shows the area banner; the read-only banner never appears (6.9, 25.3)',
    async (role) => {
      await openArea({ role });
      expect(
        screen.getAllByText('No scenario yet. Create a scenario to plan street changes.').length,
      ).toBeGreaterThan(0);
      expect(screen.queryByText(/your role can't edit scenarios/i)).toBeNull();
    },
  );
  it('shows the banner above the Inspector and no editing, save, proposal or demand switch control (25.3, 25.5)', async () => {
    const view = await openArea();
    const banner = screen.getByText('No scenario yet. Create a scenario to plan street changes.');
    const inspector = screen.getByRole('heading', { name: 'Selected feature' });
    expect(
      banner.compareDocumentPosition(inspector) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Apply changes' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'AI suggestions' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change traffic setup' })).toBeNull();
    // Selecting an intersection shows details only: no signal controls in Area_Mode.
    const user = userEvent.setup();
    await user.click(await screen.findByRole('option', { name: 'Intersection: b' }));
    expect(screen.queryByLabelText('Phase phase-0 duration (seconds)')).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Two-way' })).toBeNull();
    // The Run_Gate is published hidden.
    expect(view.bus.get('editor.runGate')).toMatchObject({ visible: false, enabled: false });
    // The zone list and the demand panel render for the area too (25.4): the zone list is the body
    // of the Places step of the Setup_Panel, one body open at a time.
    await user.click(await screen.findByRole('button', { name: /^2\. Places/ }));
    expect(await screen.findByText('Places zones-test0001')).toBeTruthy();
    expect(screen.getAllByText('SYNTHETIC DEMAND').length).toBeGreaterThan(0);
  });

  it('a study area that is not READY shows the status text, no overlay and no "Create scenario" (25.2)', async () => {
    renderEditor(
      {
        query: `areaId=${AREA_ID}`,
        scene: {
          override: {
            'areas.get': () =>
              okResult(studyArea({ status: 'PREPARING', networkRevisionId: undefined } as never)),
          },
        },
      },
      capture.spoken,
    );
    expect(
      await screen.findByText(
        'This study area is not ready yet. Status: Preparing the road network.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Options' })).toBeNull();
  });

  it('sends exactly { name (trimmed), areaId, demandRevisionId } with one key; 201 opens v000001 and announces (25.12, 25.13)', async () => {
    const user = userEvent.setup();
    const view = await openArea({
      scene: {
        override: {
          'scenarios.create': () =>
            okResult({ scenario: scenario('v000001'), version: scenarioVersion('v000001') }, 201),
        },
      },
    });
    await user.click(screen.getByRole('button', { name: 'Options' }));
    const dialog = await screen.findByRole('dialog');
    // Focus moves to "Scenario name" (25.16).
    expect(document.activeElement).toBe(within(dialog).getByLabelText('Scenario name'));
    await user.clear(within(dialog).getByLabelText('Scenario name'));
    // "Create" is disabled with its reason until the dialog is complete (25.11, 25.17).
    const create = within(dialog).getByRole('button', { name: 'Create' });
    expect(create.matches(':disabled')).toBe(true);
    expect(create.getAttribute('aria-describedby')).not.toBeNull();
    expect(within(dialog).getByText('Enter a scenario name.')).toBeTruthy();
    await user.clear(within(dialog).getByLabelText('Scenario name'));
    await user.type(within(dialog).getByLabelText('Scenario name'), '  Centro piloto  ');
    expect(within(dialog).getByText('Choose a traffic setup.')).toBeTruthy();
    await user.click(
      await within(dialog).findByRole('radio', { name: `${DEMAND_ID} (synthetic)` }),
    );
    expect(create.matches(':disabled')).toBe(false);
    await user.click(create);
    const sent = view.api.calls.filter((c) => c.id === 'scenarios.create');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toEqual({
      name: 'Centro piloto',
      areaId: AREA_ID,
      demandRevisionId: DEMAND_ID,
    });
    expect(sent[0]?.idempotencyKey).toMatch(/.+/);
    expect(sent[0]?.params).toEqual({ projectId: PROJECT_ID });
    await waitFor(() => {
      // The name is the one the Version_Service returned for the created scenario.
      expect(capture.spoken).toContain('Created scenario Base. Version v000001 is open.');
    });
    // The scenario name never reaches the log (25.18).
    expect(JSON.stringify(view.logger.entries)).not.toContain('Centro piloto');
  });

  it('a 400 places the field errors beside their inputs and keeps the name and selection (25.14)', async () => {
    const user = userEvent.setup();
    await openArea({
      scene: {
        override: {
          'scenarios.create': () =>
            errorResult('VALIDATION_ERROR', {
              status: 400,
              fieldErrors: [{ path: '/name', code: 'TOO_LONG', message: 'x' }],
            }),
        },
      },
    });
    await user.click(screen.getByRole('button', { name: 'Options' }));
    const dialog = await screen.findByRole('dialog');
    await user.clear(within(dialog).getByLabelText('Scenario name'));
    await user.type(within(dialog).getByLabelText('Scenario name'), 'Centro');
    await user.click(
      await within(dialog).findByRole('radio', { name: `${DEMAND_ID} (synthetic)` }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    const name = await within(dialog).findByLabelText('Scenario name');
    await waitFor(() => {
      expect(name.getAttribute('aria-invalid')).toBe('true');
    });
    const describedBy = name.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(describedBy)?.textContent).toContain('TOO_LONG');
    expect((name as HTMLInputElement).value).toBe('Centro');
    expect(
      within(dialog)
        .getByRole('radio', { name: `${DEMAND_ID} (synthetic)` })
        .matches(':checked'),
    ).toBe(true);
    expect(within(dialog).getByText(/Reference:/)).toBeTruthy();
  });

  it.each([
    ['FORBIDDEN', 403, false],
    ['NOT_FOUND', 404, false],
    ['VERSION_CONFLICT', 409, false],
    ['SERVICE_UNAVAILABLE', 503, true],
  ] as const)(
    'a %s (%i) keeps the inputs, loads nothing and offers Retry only when retryable (25.15)',
    async (code, status, retryable) => {
      const user = userEvent.setup();
      const view = await openArea({
        scene: { override: { 'scenarios.create': () => errorResult(code, { status, retryable }) } },
      });
      await user.click(screen.getByRole('button', { name: 'Options' }));
      const dialog = await screen.findByRole('dialog');
      await user.clear(within(dialog).getByLabelText('Scenario name'));
      await user.type(within(dialog).getByLabelText('Scenario name'), 'Centro');
      await user.click(
        await within(dialog).findByRole('radio', { name: `${DEMAND_ID} (synthetic)` }),
      );
      await user.click(within(dialog).getByRole('button', { name: 'Create' }));
      expect(await within(dialog).findByText(/Reference:/)).toBeTruthy();
      expect(within(dialog).getByLabelText<HTMLInputElement>('Scenario name').value).toBe('Centro');
      expect(view.api.calls.some((c) => c.id === 'versions.get')).toBe(false);
      expect(capture.spoken.some((s) => s.startsWith('Created scenario'))).toBe(false);
      expect(within(dialog).queryByRole('button', { name: 'Try again' }) !== null).toBe(retryable);
      if (retryable) {
        const first = view.api.calls.filter((c) => c.id === 'scenarios.create')[0]?.idempotencyKey;
        await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
        const keys = view.api.calls
          .filter((c) => c.id === 'scenarios.create')
          .map((c) => c.idempotencyKey);
        expect(keys).toEqual([first, first]);
      }
    },
  );

  it('with no READY demand revision "Create" stays disabled with the noDemand text (25.10)', async () => {
    const user = userEvent.setup();
    await openArea({
      scene: {
        override: { 'demandRevisions.list': () => okResult({ items: [], nextCursor: null }) },
      },
    });
    await user.click(screen.getByRole('button', { name: 'Options' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByText(
        'Build demand for this study area before creating a scenario.',
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Create' }).matches(':disabled')).toBe(true);
  });

  it('Escape cancels and focus returns to "Create scenario" (25.16)', async () => {
    const user = userEvent.setup();
    await openArea();
    const open = screen.getByRole('button', { name: 'Options' });
    await user.click(open);
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Options' }));
    });
  });
});
