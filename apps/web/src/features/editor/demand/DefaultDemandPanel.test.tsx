// Task 23.6: the Default_Demand_Panel and the Create_Scenario_Dialog preselection (Requirements
// 27.1 to 27.10, 27.13, 27.14, 27.17). A scripted Api_Client stands in for the server (a labeled
// fake); the artifacts come from a scripted `fetch`.
import { DEFAULT_DEMAND_ASSUMPTIONS_VERSION, ROLES, authorize, type Role } from '@simtj/contracts';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AREA_ID,
  DEFAULT_DEMAND_ID,
  LEGACY_ASSUMPTIONS_VERSION,
  PROJECT_ID,
  defaultDemandStatus,
  defaultManifest,
  defaultPointerView,
  demandPointerView,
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
  vi.useRealTimers();
});
const REVISIONS = {
  items: [demandPointerView('demand-aaa00001'), defaultPointerView()],
  nextCursor: null,
};
type DefaultDemand = ReturnType<typeof defaultDemandStatus>;
async function openArea(
  defaultDemand: DefaultDemand | undefined,
  o: RenderOptions = {},
): Promise<EditorRender> {
  const view = renderEditor(
    {
      query: `areaId=${AREA_ID}`,
      ...o,
      scene: {
        ...o.scene,
        override: {
          'areas.get': () =>
            okResult(studyArea(defaultDemand === undefined ? {} : { defaultDemand })),
          'demandRevisions.list': () => okResult(REVISIONS),
          ...o.scene?.override,
        },
      },
    },
    capture.spoken,
  );
  await screen.findByRole('region', {
    name: o.locale === 'es-MX' ? 'Preparación del área' : 'Area preparation',
  });
  return view;
}
const canEditDemand = (role: Role): boolean =>
  authorize({ role, permission: 'demand.edit', isProjectMember: true, isRunCreator: false })
    .allowed;
const RETRYABLE = defaultDemandStatus('FAILED', {
  failure: { code: 'SERVICE_UNAVAILABLE', retryable: true },
});
const panel = (): HTMLElement => screen.getByRole('region', { name: 'Area preparation' });
describe('Feature: 2d-editor Default_Demand_Panel (Requirement 27)', () => {
  it.each(ROLES)(
    '%s: "Retry" and "Replace default demand" follow demand.edit (27.7, 27.17)',
    async (role) => {
      await openArea(RETRYABLE, { role });
      expect(within(panel()).queryByRole('button', { name: 'Retry' }) !== null).toBe(
        canEditDemand(role),
      );
      expect(screen.queryByRole('button', { name: 'Replace default demand' })).toBeNull();
      capture.restore();
      capture = captureAnnouncements();
    },
  );
  it.each(ROLES)(
    '%s: "Replace default demand" follows demand.edit when READY (27.10)',
    async (role) => {
      await openArea(defaultDemandStatus('READY'), { role });
      await within(panel()).findByText('SYNTHETIC DEMAND');
      await waitFor(() => {
        expect(screen.queryByRole('button', { name: 'Replace default demand' }) !== null).toBe(
          canEditDemand(role),
        );
      });
      expect(within(panel()).queryByRole('button', { name: 'Retry' })).toBeNull();
    },
  );
  it('shows the building text for PENDING and BUILDING (27.2)', async () => {
    for (const status of ['PENDING', 'BUILDING'] as const) {
      const view = await openArea(defaultDemandStatus(status));
      expect(within(panel()).getByText('Building the default synthetic demand…')).toBeTruthy();
      expect(within(panel()).getByText('SYNTHETIC DEMAND')).toBeTruthy();
      view.unmount();
      capture.restore();
      capture = captureAnnouncements();
    }
  });
  it('shows the failed text with the code message and the correlation id for FAILED (27.2)', async () => {
    await openArea(defaultDemandStatus('FAILED'));
    expect(within(panel()).getByText(/: Failed/)).toBeTruthy();
    expect(within(panel()).getByText(/could not be generated/)).toBeTruthy();
    expect(within(panel()).getByText(/Reference:/)).toBeTruthy();
    // Not retryable: no retry control, whatever the role.
    expect(within(panel()).queryByRole('button', { name: 'Retry' })).toBeNull();
  });
  it('shows the absent text, and offers retry to demand.edit (27.2, 27.6)', async () => {
    await openArea(undefined);
    expect(within(panel()).getByText(/Not generated/)).toBeTruthy();
    expect(within(panel()).getByRole('button', { name: 'Retry' })).toBeTruthy();
  });
  it('READY shows the banner, the assumptions and every volume with its unit (27.4, 27.17)', async () => {
    await openArea(defaultDemandStatus('READY'));
    const p = panel();
    expect(within(p).getByText('SYNTHETIC DEMAND')).toBeTruthy();
    expect(await within(p).findByText('Assumptions version')).toBeTruthy();
    expect(within(p).getByText(DEFAULT_DEMAND_ASSUMPTIONS_VERSION)).toBeTruthy();
    expect(within(p).getByText('07:00–08:00')).toBeTruthy();
    expect(within(p).getByText('42')).toBeTruthy();
    expect(within(p).getByText('Car: 87% · Motorcycle: 5% · Truck: 8%')).toBeTruthy();
    expect(within(p).getByText('Motorcycle volume')).toBeTruthy();
    expect(within(p).getByText('60 vehicles per hour (assumed)')).toBeTruthy();
    expect(within(p).getByText('Primary: 400 vehicles per hour (assumed)')).toBeTruthy();
    expect(within(p).getByText('Through-traffic share')).toBeTruthy();
    expect(within(p).getByText('30%')).toBeTruthy();
    expect(within(p).getByText('15%')).toBeTruthy();
    expect(within(p).getByText('2 used, 1 excluded')).toBeTruthy();
    const table = within(p).getByRole('table', { name: /Origin-destination volumes/ });
    const cells = within(table)
      .getAllByRole('cell')
      .map((c) => c.textContent);
    expect(cells).toContain('120 vehicles per hour (assumed)');
    expect(cells).toContain('80 vehicles per hour (assumed)');
    // Nothing presents the demand as observed, measured or typical (27.14).
    expect(p.textContent).not.toMatch(/\b(observed|measured|typical)\b(?! traffic counts)/i);
  });
  it('READY with a default-demand-1.0.0 profile shows no motorcycle share or volume', async () => {
    await openArea(
      defaultDemandStatus('READY', { assumptionsVersion: LEGACY_ASSUMPTIONS_VERSION }),
      {
        scene: { fetchBodies: { manifest: defaultManifest({ legacy: true }) } },
      },
    );
    const p = panel();
    expect(await within(p).findByText(LEGACY_ASSUMPTIONS_VERSION)).toBeTruthy();
    expect(within(p).getByText('Car: 92% · Truck: 8%')).toBeTruthy();
    expect(within(p).queryByText('Motorcycle volume')).toBeNull();
    expect(p.textContent).not.toMatch(/Motorcycle/);
  });
  it('an invalid default (a USER revision) shows the invalid text and offers no preselection (27.5, 27.8)', async () => {
    const user = userEvent.setup();
    await openArea(defaultDemandStatus('READY'), {
      scene: { override: { 'demandRevisions.get': () => okResult(demandPointerView()) } },
    });
    expect(await within(panel()).findByText('The default demand data is invalid.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Options' }));
    const dialog = await screen.findByRole('dialog');
    const radio = await within(dialog).findByRole('radio', {
      name: `${DEFAULT_DEMAND_ID} (synthetic, default)`,
    });
    expect((radio as HTMLInputElement).checked).toBe(false);
    expect(within(dialog).getByRole('button', { name: 'Create' }).matches(':disabled')).toBe(true);
  });
  it('a manifest that fails its Contract shows the invalid text (27.5)', async () => {
    await openArea(defaultDemandStatus('READY'), {
      scene: { fetchBodies: { manifest: { ...defaultManifest(), unknownField: true } } },
    });
    expect(await within(panel()).findByText('The default demand data is invalid.')).toBeTruthy();
    expect(within(panel()).queryByText('Assumptions version')).toBeNull();
  });
  it('"Retry" sends POST default-demand with one Idempotency-Key and then polls (27.3, 27.6)', async () => {
    const user = userEvent.setup();
    const view = await openArea(RETRYABLE, {
      scene: {
        override: {
          'areas.defaultDemand': () => okResult(defaultDemandStatus('PENDING'), 202),
        },
      },
    });
    await user.click(within(panel()).getByRole('button', { name: 'Retry' }));
    const sent = view.api.calls.filter((c) => c.id === 'areas.defaultDemand');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.params).toEqual({ projectId: PROJECT_ID, areaId: AREA_ID });
    expect(sent[0]?.idempotencyKey).toMatch(/.+/);
    expect(sent[0]?.body).toBeUndefined();
    expect(await within(panel()).findByText('Building the default synthetic demand…')).toBeTruthy();
    expect(within(panel()).queryByRole('button', { name: 'Retry' })).toBeNull();
    await waitFor(() => {
      expect(capture.spoken).toContain('Building the default synthetic demand…');
    });
  });
  it('a rejected retry shows the error and keeps the failure (27.6)', async () => {
    const user = userEvent.setup();
    await openArea(RETRYABLE, {
      scene: {
        override: { 'areas.defaultDemand': () => errorResult('FORBIDDEN', { status: 403 }) },
      },
    });
    await user.click(within(panel()).getByRole('button', { name: 'Retry' }));
    expect(await within(panel()).findByText("You don't have permission to do this.")).toBeTruthy();
    expect(within(panel()).getByText(/could not be generated/)).toBeTruthy();
  });
  it('re-reads the study area every 3 seconds, announces the change once, then shows READY content (27.3)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true });
    let reads = 0;
    const view = await openArea(defaultDemandStatus('PENDING'), {
      scene: {
        override: {
          'areas.get': () => {
            reads += 1;
            return okResult(
              studyArea({
                defaultDemand: defaultDemandStatus(reads >= 3 ? 'READY' : 'PENDING'),
              }),
            );
          },
        },
      },
    });
    expect(reads).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_900);
    });
    expect(reads).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(reads).toBe(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_100);
    });
    expect(reads).toBe(3);
    expect(await within(panel()).findByText('Assumptions version')).toBeTruthy();
    expect(
      capture.spoken.filter((s) => s === 'The default synthetic demand is ready.'),
    ).toHaveLength(1);
    // No further study area reads once READY.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(reads).toBe(3);
    expect(view.api.calls.filter((c) => c.id === 'areas.get').length).toBe(3);
  });
  it('after 10 minutes of PENDING it shows "Still building" and reads no more (27.3)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true });
    let reads = 0;
    await openArea(defaultDemandStatus('PENDING'), {
      scene: {
        override: {
          'areas.get': () => {
            reads += 1;
            return okResult(studyArea({ defaultDemand: defaultDemandStatus('PENDING') }));
          },
        },
      },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(601_000);
    });
    expect(await within(panel()).findByText('Still building. Reload to check again.')).toBeTruthy();
    const after = reads;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(reads).toBe(after);
    // 10 minutes at 3 seconds is about 200 reads, never an unbounded number.
    expect(after).toBeLessThanOrEqual(202);
  });
  it('"Replace default demand" starts the Demand_Draft from the default and moves focus to the OD table (27.10)', async () => {
    const user = userEvent.setup();
    const view = await openArea(defaultDemandStatus('READY'));
    const replace = await screen.findByRole('button', { name: 'Replace default demand' });
    await waitFor(() => {
      expect(replace.matches(':disabled')).toBe(false);
    });
    const before = view.api.calls.length;
    await user.click(replace);
    await waitFor(() => {
      expect(document.activeElement?.id).toBe('ed-od-h');
    });
    // Replacing is local: no write, and the default revision is only read (27.11).
    expect(view.api.calls.slice(before).filter((c) => c.id.endsWith('create'))).toEqual([]);
    expect(screen.queryByRole('button', { name: /delete|edit default/i })).toBeNull();
  });
  it('es-MX: the heading and status read in Spanish (27.1, 27.2)', async () => {
    await openArea(defaultDemandStatus('BUILDING'), { locale: 'es-MX' });
    const region = screen.getByRole('region', { name: 'Preparación del área' });
    expect(within(region).getByText('Generando la demanda sintética por defecto…')).toBeTruthy();
  });
  it('is a Tab stop, labeled by its heading (27.1)', async () => {
    const user = userEvent.setup();
    await openArea(defaultDemandStatus('READY'), { role: 'simtj-player' });
    const region = panel();
    expect(region.getAttribute('tabindex')).toBe('0');
    region.focus();
    expect(document.activeElement).toBe(region);
    await user.tab();
    expect(document.activeElement).not.toBe(region);
  });
  it('axe finds no serious violation in the READY panel (27.17)', async () => {
    await openArea(defaultDemandStatus('READY'));
    await within(panel()).findByText('Assumptions version');
    const results = await axe.run(panel(), { rules: { 'color-contrast': { enabled: false } } });
    const serious = results.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical',
    );
    expect(
      serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
    ).toEqual([]);
  });
});
describe('Feature: 2d-editor default preselection in the Create_Scenario_Dialog (27.8, 27.9)', () => {
  it('selects the default demand revision so "Create" needs only a name; every listed revision stays selectable', async () => {
    const user = userEvent.setup();
    const view = await openArea(defaultDemandStatus('READY'), {
      scene: {
        override: {
          'scenarios.create': () =>
            okResult({ scenario: scenario('v000001'), version: scenarioVersion('v000001') }, 201),
        },
      },
    });
    await user.click(screen.getByRole('button', { name: 'Options' }));
    const dialog = await screen.findByRole('dialog');
    const def = await within(dialog).findByRole('radio', {
      name: `${DEFAULT_DEMAND_ID} (synthetic, default)`,
    });
    expect((def as HTMLInputElement).checked).toBe(true);
    const other = within(dialog).getByRole('radio', { name: 'demand-aaa00001 (synthetic)' });
    expect((other as HTMLInputElement).checked).toBe(false);
    const create = within(dialog).getByRole('button', { name: 'Create' });
    await user.clear(within(dialog).getByLabelText('Scenario name'));
    expect(create.matches(':disabled')).toBe(true);
    expect(within(dialog).getByText('Enter a scenario name.')).toBeTruthy();
    await user.clear(within(dialog).getByLabelText('Scenario name'));
    await user.type(within(dialog).getByLabelText('Scenario name'), 'Primer escenario');
    expect(create.matches(':disabled')).toBe(false);
    // The user can still choose another revision.
    await user.click(other);
    expect((other as HTMLInputElement).checked).toBe(true);
    await user.click(def);
    await user.click(create);
    const sent = view.api.calls.filter((c) => c.id === 'scenarios.create');
    expect(sent[0]?.body).toEqual({
      name: 'Primer escenario',
      areaId: AREA_ID,
      demandRevisionId: DEFAULT_DEMAND_ID,
    });
  });
  it('leaves the selection empty when no default revision is listed (27.8)', async () => {
    const user = userEvent.setup();
    await openArea(undefined, {
      scene: {
        override: {
          'demandRevisions.list': () =>
            okResult({ items: [demandPointerView('demand-aaa00001')], nextCursor: null }),
        },
      },
    });
    await user.click(screen.getByRole('button', { name: 'Options' }));
    const dialog = await screen.findByRole('dialog');
    const radio = await within(dialog).findByRole('radio', { name: 'demand-aaa00001 (synthetic)' });
    expect((radio as HTMLInputElement).checked).toBe(false);
  });
});
describe('Feature: 2d-editor current demand line of a default version (27.13)', () => {
  it('shows "(synthetic, default)" when the version demand revision has origin DEFAULT', async () => {
    renderEditor(
      {
        scene: {
          override: { 'demandRevisions.get': () => okResult(defaultPointerView()) },
        },
      },
      capture.spoken,
    );
    expect(
      await screen.findByText('Current demand: demand-test0001 (synthetic, default)'),
    ).toBeTruthy();
  });
  it('keeps "(synthetic)" for a USER revision', async () => {
    renderEditor({}, capture.spoken);
    expect(await screen.findByText('Current demand: demand-test0001 (synthetic)')).toBeTruthy();
  });
});
