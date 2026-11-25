// The Setup_Panel over the real Area_Mode session (labeled fakes: scripted Api_Client, artifact
// fetch; jsdom, no WebGL). Structure, one open body, "Go to" wiring, To do focus targets, live
// announcements, permissions per role, starter values and the Simple view through main's events.
import { ROLES, authorize, type Role } from '@simtj/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AREA_ID, DEMAND_ID } from '../testing/fixtures';
import {
  captureAnnouncements,
  okResult,
  renderEditor,
  type EditorRender,
  type RenderOptions,
} from '../testing/render';
import { closeDialog, openEntrances } from '../testing/entrances';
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
        override: { 'demandRevisions.list': () => okResult(REVISIONS), ...o.scene?.override },
      },
    },
    capture.spoken,
  );
  await screen.findByRole('heading', { name: 'Set up traffic' });
  await screen.findByRole('button', { name: /^3\./ });
  return view;
}
const headers = (): HTMLElement[] =>
  screen.getAllByRole('button', { name: /^\d\. / }).filter((b) => b.id.startsWith('ed-setup-head'));
const header = (n: number): HTMLElement =>
  screen.getByRole('button', { name: new RegExp(`^${String(n)}\\. `) });
async function until(fn: () => void): Promise<void> {
  await waitFor(fn, { timeout: 5000 });
}
const can = (role: Role, permission: Parameters<typeof authorize>[0]['permission']): boolean =>
  authorize({ role, permission, isProjectMember: true, isRunCreator: false }).allowed;
describe('Setup_Panel structure (R1, R3)', () => {
  it('lists six steps in order, each with a status in words, and marks one current step', async () => {
    await openArea();
    const hs = headers();
    expect(hs).toHaveLength(6);
    expect(
      hs.map(
        (h) => /^(\d)\. ([^\n]*?)(To do|In progress|Done|Waiting|Needs)/.exec(h.textContent)?.[1],
      ),
    ).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(hs.filter((h) => h.getAttribute('aria-current') === 'step')).toHaveLength(1);
    expect(header(1).textContent).toMatch(/Done/);
    expect(header(5).textContent).toMatch(/Waiting/);
  });
  it('opens one body at a time, the current step first', async () => {
    const user = userEvent.setup();
    await openArea();
    expect(header(3).getAttribute('aria-expanded')).toBe('true');
    expect(headers().filter((h) => h.getAttribute('aria-expanded') === 'true')).toHaveLength(1);
    await user.click(header(2));
    expect(header(2).getAttribute('aria-expanded')).toBe('true');
    expect(header(3).getAttribute('aria-expanded')).toBe('false');
    expect(await screen.findByText('Places zones-test0001')).toBeTruthy();
    // The current step stays marked while another body is open.
    expect(header(3).getAttribute('aria-current')).toBe('step');
  });
  it('keeps the Area preparation card above the steps, with its quick path', async () => {
    await openArea();
    const region = await screen.findByRole('region', { name: 'Area preparation' });
    expect(region).toBeTruthy();
    expect(
      region.compareDocumentPosition(header(1)) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
  it('a blocked step says why and its "Go to" button opens the step it waits for', async () => {
    const user = userEvent.setup();
    await openArea();
    await user.click(header(5));
    expect(await screen.findByText('Mark the entrances and exits first.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Build demand' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Go to Entrances and exits' }));
    await until(() => {
      expect(header(3).getAttribute('aria-expanded')).toBe('true');
      expect(document.activeElement?.id).toBe('ed-setup-head-entrances');
    });
  });
  it('Continue opens the next step once a step is done', async () => {
    const user = userEvent.setup();
    await openArea();
    await user.click(header(2));
    await user.click(
      await screen.findByRole('button', { name: 'Continue to Entrances and exits' }),
    );
    await until(() => {
      expect(header(3).getAttribute('aria-expanded')).toBe('true');
    });
  });
});
describe('To do list (R10)', () => {
  it('has at most three items and every item focuses a field that exists', async () => {
    const user = userEvent.setup();
    await openArea();
    const list = screen.getByRole('region', { name: 'To do' });
    const items = within(list).getAllByRole('button');
    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThanOrEqual(3);
    for (let i = 0; i < items.length; i += 1) {
      const button = within(screen.getByRole('region', { name: 'To do' })).getAllByRole('button')[
        i
      ];
      if (button === undefined) throw new Error('missing to do button');
      await user.click(button);
      await until(() => {
        const active = document.activeElement as HTMLElement | null;
        expect(active?.hasAttribute('data-setup-field') || active?.id.startsWith('ed-')).toBe(true);
      });
    }
  });
});
describe('live region', () => {
  it('announces a step becoming done once, and nothing on first render', async () => {
    const user = userEvent.setup();
    await openArea();
    const live = screen.getByTestId('setup-live');
    expect(live.textContent).toBe('');
    await user.click(header(4));
    await user.click(
      await screen.findByRole('button', { name: 'Start from typical weekday morning' }),
    );
    await until(() => {
      expect(header(4).textContent).toMatch(/Done/);
    });
    expect(live.textContent).toBe('Trips: done.');
    const spoken = capture.spoken.filter((s) => s === 'Trips: done.');
    expect(spoken.length).toBeLessThanOrEqual(1);
  });
});
describe('Trips step (R6)', () => {
  it('Start from typical weekday morning fills example cells, labeled synthetic; Start empty removes only those', async () => {
    const user = userEvent.setup();
    await openArea();
    await user.click(header(4));
    expect(screen.queryByText(/Example assumptions, synthetic/)).toBeNull();
    await user.click(
      await screen.findByRole('button', { name: 'Start from typical weekday morning' }),
    );
    const note = await screen.findByText(
      'Example assumptions, synthetic. Change them to fit your case.',
    );
    expect(note).toBeTruthy();
    // Edit one value: it is the user's now, and Start empty keeps it.
    const fields = screen.getAllByRole('textbox', { name: /Cars per hour from/ });
    const field = fields[0] as HTMLInputElement;
    await user.clear(field);
    await user.type(field, '77');
    await user.tab();
    await until(() => {
      expect(
        screen
          .getAllByRole<HTMLInputElement>('textbox', { name: /Cars per hour from/ })
          .some((f) => f.value === '77'),
      ).toBe(true);
    });
    await user.click(screen.getByRole('button', { name: 'Start empty' }));
    await until(() => {
      const values = screen
        .getAllByRole<HTMLInputElement>('textbox', { name: /Cars per hour from/ })
        .map((f) => f.value);
      expect(values).toContain('77');
    });
    // No label once nothing is an example any more.
    await until(() => {
      expect(screen.queryByText(/Example assumptions, synthetic/)).toBeNull();
    });
  });
  it('shows row-level validation for a value that is not a whole number and sends nothing', async () => {
    const user = userEvent.setup();
    const view = await openArea();
    await user.click(header(4));
    const field = (
      await screen.findAllByRole<HTMLInputElement>('textbox', { name: /Cars per hour from/ })
    )[0] as HTMLInputElement;
    await user.clear(field);
    await user.type(field, '1.5');
    await user.tab();
    expect(await screen.findByText('Enter a whole number.')).toBeTruthy();
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(view.api.calls.filter((c) => c.id === 'demandBuilds.create')).toHaveLength(0);
  });
  it('the Advanced view is the existing table over the same draft, and switching back keeps the values', async () => {
    const user = userEvent.setup();
    await openArea();
    await user.click(header(4));
    await user.click(
      await screen.findByRole('button', { name: 'Start from typical weekday morning' }),
    );
    await screen.findAllByRole('textbox', { name: /Cars per hour from/ });
    await user.click(screen.getByRole('radio', { name: 'Advanced' }));
    // The table now lives in the trips dialog; the side column shows a summary and its opener.
    expect(await screen.findByText(/^Trip rows: \d+$/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Edit trips between places' }));
    const table = await screen.findByRole('table', { name: 'Trips between places' });
    expect(within(table).getAllByRole('row').length).toBeGreaterThan(1);
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(document.getElementById('ed-demand-h')).not.toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Simple' }));
    expect(await screen.findAllByRole('textbox', { name: /Cars per hour from/ })).not.toHaveLength(
      0,
    );
  });
});
describe('Entrances step (R5)', () => {
  it('shows a summary and opens the dialog; the choices map to the Traffic_Input flags', async () => {
    const user = userEvent.setup();
    await openArea();
    expect((await screen.findByTestId('entrances-summary')).textContent).toBe(
      '0 of 1 roads marked · 0 entrances, 0 exits',
    );
    // No road list in the side column: the choices are in the dialog.
    expect(screen.queryByRole('radio', { name: 'Enter' })).toBeNull();
    const dialog = await openEntrances(user);
    const enter = within(dialog).getByRole('radio', { name: 'Enter' });
    expect((enter as HTMLInputElement).checked).toBe(false);
    await user.click(enter);
    await until(() => {
      expect(within(dialog).getByRole<HTMLInputElement>('radio', { name: 'Enter' }).checked).toBe(
        true,
      );
    });
    await user.click(within(dialog).getByRole('radio', { name: 'Both' }));
    await until(() => {
      expect(within(dialog).getByRole<HTMLInputElement>('radio', { name: 'Both' }).checked).toBe(
        true,
      );
    });
    await user.click(within(dialog).getByRole('radio', { name: 'Not used' }));
    await until(() => {
      expect(
        within(dialog).getByRole<HTMLInputElement>('radio', { name: 'Not used' }).checked,
      ).toBe(true);
    });
    await user.click(within(dialog).getByRole('radio', { name: 'Both' }));
    await closeDialog(user, dialog);
    await until(() => {
      expect(screen.getByTestId('entrances-summary').textContent).toBe(
        '1 of 1 roads marked · 1 entrances, 1 exits',
      );
    });
    expect(document.activeElement).toBe(
      screen.getAllByRole('button', { name: 'Edit entrances and exits' })[0],
    );
  });
});
describe('permissions of the new controls per role (R3.8, R11.5)', () => {
  it.each(ROLES)('%s: entrances and starter values follow demand.edit', async (role) => {
    const user = userEvent.setup();
    await openArea({ role });
    await until(() => {
      expect(screen.queryAllByRole('button', { name: 'Edit entrances and exits' }).length > 0).toBe(
        can(role, 'demand.edit'),
      );
      expect(screen.queryAllByRole('button', { name: 'View entrances and exits' }).length > 0).toBe(
        !can(role, 'demand.edit'),
      );
    });
    const dialog = await openEntrances(user, !can(role, 'demand.edit'));
    expect(within(dialog).queryAllByRole('radio').length > 0).toBe(can(role, 'demand.edit'));
    await closeDialog(user, dialog);
    await user.click(header(4));
    await until(() => {
      expect(
        screen.queryByRole('button', { name: 'Start from typical weekday morning' }) !== null,
      ).toBe(can(role, 'demand.edit'));
    });
    expect(screen.queryAllByRole('textbox', { name: /Cars per hour from/ }).length > 0).toBe(
      can(role, 'demand.edit'),
    );
    // Every role sees the synthetic label in the step.
    expect(screen.getAllByText('SYNTHETIC DEMAND').length).toBeGreaterThan(0);
  });
});
const BUILT_ID = 'demand-test0002';
const buildBody = (
  status: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  schemaVersion: '1.0.0',
  demandBuildId: 'dbuild-test0001',
  projectId: 'prj-test0001',
  zoneSetRevisionId: 'zones-test0001',
  networkRevisionId: 'net-unit-0001',
  inputsS3Key: 'k',
  status,
  synthetic: true,
  dataLabel: 'SYNTHETIC_DEMAND',
  createdBy: '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b',
  correlationId: '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f',
  createdAt: '2026-10-30T20:00:00Z',
  ...extra,
});
describe('custom path: entrances, trips, build, create (R5 to R8)', () => {
  it('builds from the draft and creates the scenario on the built traffic setup', async () => {
    const user = userEvent.setup();
    let clicks = 0;
    let keystrokes = 0;
    const click = async (el: HTMLElement): Promise<void> => {
      clicks += 1;
      await user.click(el);
    };
    const view = await openArea({
      polyfillDialog: true,
      scene: {
        override: {
          'demandBuilds.create': () => okResult(buildBody('PENDING'), 202),
          'demandBuilds.get': () => okResult(buildBody('READY', { demandRevisionId: BUILT_ID })),
          'demandRevisions.list': () =>
            okResult({
              items: [{ ...REVISIONS.items[0], demandRevisionId: BUILT_ID }, REVISIONS.items[0]],
              nextCursor: null,
            }),
          'scenarios.create': () =>
            okResult(
              {
                scenario: { scenarioId: 'scn-new00001', name: 'Mine', areaId: AREA_ID },
                version: { versionId: 'v000001', demandRevisionId: BUILT_ID },
              },
              201,
            ),
        },
      },
    });
    await click(
      (
        await screen.findAllByRole('button', { name: 'Edit entrances and exits' })
      )[0] as HTMLElement,
    );
    await click(await screen.findByRole('radio', { name: 'Both' }));
    await click(screen.getByRole('button', { name: 'Done' }));
    await click(header(4));
    await click(await screen.findByRole('button', { name: 'Start from typical weekday morning' }));
    await until(() => {
      expect(header(5).textContent).toMatch(/To do/);
    });
    await click(header(5));
    await click(await screen.findByRole('button', { name: 'Build demand' }));
    expect(view.api.calls.filter((c) => c.id === 'demandBuilds.create')).toHaveLength(1);
    expect(
      await screen.findByText(
        'The traffic is built from your trips (synthetic).',
        {},
        { timeout: 8000 },
      ),
    ).toBeTruthy();
    await until(() => {
      expect(header(5).textContent).toMatch(/Done/);
    });
    await click(header(6));
    await click(await screen.findByRole('button', { name: 'Name and create scenario…' }));
    const dialog = await screen.findByRole('dialog');
    const built = await within(dialog).findByRole<HTMLInputElement>('radio', {
      name: `${BUILT_ID} (synthetic)`,
    });
    await until(() => {
      expect(built.checked).toBe(true);
    });
    const name = within(dialog).getByLabelText('Scenario name');
    await user.clear(name);
    await user.type(name, 'Mine');
    keystrokes += 'Mine'.length;
    await click(within(dialog).getByRole('button', { name: 'Create' }));
    // Recorded in PERFORMANCE.md: the scripted custom path, counted as it ran.
    // eslint-disable-next-line no-console -- recorded in PERFORMANCE.md
    console.info(
      `SETUP-MEASURE custom path: ${String(clicks)} clicks, ${String(keystrokes)} keystrokes`,
    );
    await until(() => {
      expect(view.api.calls.filter((c) => c.id === 'scenarios.create')).toHaveLength(1);
    });
    expect(view.api.calls.find((c) => c.id === 'scenarios.create')?.body).toEqual({
      name: 'Mine',
      areaId: AREA_ID,
      demandRevisionId: BUILT_ID,
    });
  }, 30_000);
  it('a failed build reads as failed, never as success, and can be built again (R7.6)', async () => {
    const user = userEvent.setup();
    await openArea({
      scene: {
        override: {
          'demandBuilds.create': () =>
            okResult(
              buildBody('FAILED', {
                failure: { code: 'DEMAND_UNROUTABLE_THRESHOLD', message: 'x', retryable: false },
              }),
              202,
            ),
        },
      },
    });
    await user.click(
      (
        await screen.findAllByRole('button', { name: 'Edit entrances and exits' })
      )[0] as HTMLElement,
    );
    await user.click(await screen.findByRole('radio', { name: 'Both' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(header(4));
    await user.click(
      await screen.findByRole('button', { name: 'Start from typical weekday morning' }),
    );
    await user.click(header(5));
    await user.click(await screen.findByRole('button', { name: 'Build demand' }));
    await screen.findAllByRole('alert');
    expect(header(5).textContent).toMatch(/The last build failed\./);
    expect(header(5).textContent).not.toMatch(/Done|Traffic is ready/);
    expect(screen.queryByText('The traffic is built from your trips (synthetic).')).toBeNull();
    expect(header(6).textContent).toMatch(/Waiting/);
    // The way forward: a "Go to" button for the step that fixes it, and the build button again.
    expect(screen.getByRole('button', { name: 'Go to Entrances and exits' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Build demand' }).matches(':disabled')).toBe(false);
  }, 30_000);
});
describe('wording and logs (R2, R11.6)', () => {
  it('no step or To do text shows a SUMO word to the user, and logs hold no names, volumes or URLs', async () => {
    const user = userEvent.setup();
    const view = await openArea();
    await user.click(header(4));
    await user.click(
      await screen.findByRole('button', { name: 'Start from typical weekday morning' }),
    );
    await user.click(header(3));
    await user.click(
      (
        await screen.findAllByRole('button', { name: 'Edit entrances and exits' })
      )[0] as HTMLElement,
    );
    await user.click(await screen.findByRole('radio', { name: 'Enter' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    const panel = screen.getByRole('heading', { name: 'Set up traffic' }).closest('section');
    const text = (panel?.textContent ?? '').replace(
      /Technical details \(this step\)[^]*?(?=\d\. |$)/g,
      '',
    );
    expect(text).not.toMatch(/\b(gateway|junction|OD matrix)\b/i);
    const logs = JSON.stringify(view.logger.entries);
    expect(logs).not.toMatch(/Centro|Otay|https?:\/\//);
    expect(logs).not.toMatch(/"vehiclesPerHour"/);
  });
});
describe('Edit mode keeps its panel order and adds only the Traffic setup summary (R3, 2d-editor 15.11)', () => {
  it('a scenario version has no Setup_Panel, and the collapsed summary sits just before Advanced', async () => {
    const user = userEvent.setup();
    renderEditor({}, capture.spoken);
    await screen.findByText('Traffic setup');
    expect(screen.queryByRole('heading', { name: 'Set up traffic' })).toBeNull();
    const summary = screen.getByText('Traffic setup').closest('details');
    const advanced = document.getElementById('ed-advanced');
    expect(summary?.open).toBe(false);
    expect(
      summary !== null &&
        advanced !== null &&
        summary.compareDocumentPosition(advanced) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The feature list keeps its place before it (focus order).
    const list = document.getElementById('ed-feature-list');
    expect(
      list !== null &&
        summary !== null &&
        list.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await user.click(screen.getByText('Traffic setup'));
    await user.click(screen.getByRole('button', { name: 'Open advanced traffic settings' }));
    expect((advanced as HTMLDetailsElement).open).toBe(true);
  });
});
