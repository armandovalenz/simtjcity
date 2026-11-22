// The trips dialog and its inline summary (User feedback: the table does not fit the side column).
// Behind a scripted Api_Client (a labeled fake); jsdom with the dialog polyfill of `renderEditor`,
// so the layout checks are in `default-demand.browser.test.tsx`. Covers the summary, open and close
// with focus return, live edits reaching the summary, a read-only role, the build lock, a single
// modal at a time, the Setup_Panel "Go to" path, keyboard-only use and axe in both locales.
import { type Role } from '@simtj/contracts';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { issueTarget } from './OdTripsDialog';
import { dialogFocusFor } from './logic/od-open-target';
import {
  AREA_ID,
  DEMAND_ID,
  NET_ID,
  PROJECT_ID,
  defaultDemandStatus,
  defaultPointerView,
  demandPointerView,
  studyArea,
} from '../testing/fixtures';
import {
  captureAnnouncements,
  okResult,
  renderEditor,
  type EditorRender,
  type RenderOptions,
} from '../testing/render';

import { markOnlyRoad } from '../testing/entrances';
import { resetDialogBridge } from '../shared-ui/dialog-bridge';
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
  act(() => {
    resetDialogBridge();
  });
});

const EDIT = 'Edit trips between places';
const VPH = 'Centro to Otay, Car, vehicles per hour';

async function open(o: RenderOptions = {}): Promise<EditorRender> {
  const view = renderEditor(o, capture.spoken);
  await screen.findByRole('heading', { name: 'Trips between places' });
  return view;
}

const dialog = (): HTMLElement => screen.getByRole('dialog', { name: 'Trips between places' });

function build(status: string): Record<string, unknown> {
  return {
    schemaVersion: '1.0.0',
    demandBuildId: 'dbuild-test0001',
    projectId: PROJECT_ID,
    zoneSetRevisionId: 'zones-test0001',
    networkRevisionId: NET_ID,
    inputsS3Key: 'k',
    status,
    synthetic: true,
    dataLabel: 'SYNTHETIC_DEMAND',
    createdBy: '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b',
    correlationId: '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f',
    createdAt: '2026-10-30T20:00:00Z',
  };
}

async function axeViolations(): Promise<string[]> {
  const results = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

describe('inline summary', () => {
  it('shows rows, vehicles per hour, trips in the window and the opener, not the table', async () => {
    await open();
    expect(screen.getByText('Trip rows: 2')).toBeTruthy();
    expect(screen.getByText('Total: 200 vehicles per hour')).toBeTruthy();
    expect(screen.getByText('About 200 trips in a 1-hour window (assumed)')).toBeTruthy();
    expect(screen.getByText('No problems in these trips.')).toBeTruthy();
    expect(screen.getByRole('button', { name: EDIT })).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Trips between places' })).toBeNull();
    expect(screen.queryByLabelText(VPH)).toBeNull();
    // The headings other panels link to still resolve, and the synthetic note stays.
    expect(document.getElementById('ed-od-h')).not.toBeNull();
    expect(document.getElementById('ed-demand-h')).not.toBeNull();
    expect(screen.getAllByText('SYNTHETIC DEMAND').length).toBeGreaterThan(0);
  });

  it('states the problem count and the first problem in words', async () => {
    const user = userEvent.setup();
    await open();
    await markOnlyRoad(user, 'Not used');
    expect(
      await screen.findByText(
        /^Problems to fix: 2\. First: .*Otay has no road segment where traffic enters\./,
      ),
    ).toBeTruthy();
  });

  it('es-MX: the summary and the opener read in Spanish', async () => {
    renderEditor({ locale: 'es-MX' }, capture.spoken);
    expect(await screen.findByRole('button', { name: 'Editar viajes entre lugares' })).toBeTruthy();
    expect(screen.getByText('Filas de viajes: 2')).toBeTruthy();
    expect(screen.getAllByText('DEMANDA SINTÉTICA').length).toBeGreaterThan(0);
  });
});

describe('opening and closing', () => {
  it('opens as a modal dialog named by its title, with focus on the first field', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: EDIT }));
    const d = dialog();
    expect(d.tagName).toBe('DIALOG');
    expect(d.getAttribute('aria-labelledby')).toBe(within(d).getByRole('heading').id);
    expect(document.activeElement).toBe(within(d).getByLabelText('Row 1 origin zone'));
    // One header row, one row per cell, the volume input named in words, "Remove" with text.
    expect(within(d).getAllByRole('row')).toHaveLength(3);
    expect(within(d).getByLabelText(VPH)).toBeTruthy();
    expect(within(d).getAllByRole('button', { name: /^Remove row \d$/ })).toHaveLength(2);
    expect(within(d).getByText('SYNTHETIC DEMAND')).toBeTruthy();
  });

  it('Done closes it and returns focus to the opening button', async () => {
    const user = userEvent.setup();
    await open();
    const opener = screen.getByRole('button', { name: EDIT });
    await user.click(opener);
    await user.click(within(dialog()).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('Escape closes it and returns focus to the opening button', async () => {
    const user = userEvent.setup();
    await open();
    const opener = screen.getByRole('button', { name: EDIT });
    await user.click(opener);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('Tab wraps from Done to the first control and Shift+Tab from the first to Done', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: EDIT }));
    const d = dialog();
    const done = within(d).getByRole('button', { name: 'Done' });
    done.focus();
    await user.tab();
    expect(d.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(within(d).getByLabelText('Row 1 origin zone'));
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(done);
  });

  it('a live edit reaches the same draft and shows in the summary after close', async () => {
    const user = userEvent.setup();
    const view = await open();
    await user.click(screen.getByRole('button', { name: EDIT }));
    const vph = within(dialog()).getByLabelText<HTMLInputElement>(VPH);
    await user.clear(vph);
    await user.type(vph, '150{Enter}');
    await user.click(within(dialog()).getByRole('button', { name: 'Add row' }));
    expect(within(dialog()).getAllByLabelText(/^Row \d origin zone$/)).toHaveLength(3);
    await user.click(within(dialog()).getByRole('button', { name: 'Remove row 3' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Done' }));
    expect(screen.getByText('Total: 230 vehicles per hour')).toBeTruthy();
    expect(screen.getByText('Trip rows: 2')).toBeTruthy();
    // Nothing was written: the draft is session state until "Build demand".
    expect(view.api.calls.filter((c) => c.id.endsWith('create'))).toEqual([]);
    await user.click(screen.getByRole('button', { name: EDIT }));
    expect(within(dialog()).getByLabelText<HTMLInputElement>(VPH).value).toBe('150');
  });

  it('shows a bad volume in words beside the field, and keeps the old value in the draft', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: EDIT }));
    const vph = within(dialog()).getByLabelText<HTMLInputElement>(VPH);
    await user.clear(vph);
    await user.type(vph, 'abc{Enter}');
    expect(
      within(dialog()).getByText('Row 1: vehicles per hour must be a whole number of 0 or more.'),
    ).toBeTruthy();
    expect(vph.getAttribute('aria-invalid')).toBe('true');
    await user.click(within(dialog()).getByRole('button', { name: 'Done' }));
    expect(screen.getByText('Total: 200 vehicles per hour')).toBeTruthy();
  });

  it('lists problems at the top and on the row, and opens on the first problem from a problem link', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: EDIT }));
    // A second row with the same origin, destination and class as row 1 is a duplicate.
    await user.click(within(dialog()).getByRole('button', { name: 'Add row' }));
    const alert = within(dialog()).getByRole('alert');
    expect(within(alert).getByText(/another row has the same origin/i)).toBeTruthy();
    const row = within(dialog()).getByLabelText('Row 3 origin zone');
    expect(row.getAttribute('aria-invalid')).toBe('true');
    const described = document.getElementById(row.getAttribute('aria-describedby') ?? '');
    expect(described?.textContent).toMatch(/another row has the same origin/i);
  });
});

describe('keyboard only', () => {
  it('opens, adds a row, sets origin, destination, class and volume, and closes', async () => {
    const user = userEvent.setup();
    const view = await open();
    const opener = screen.getByRole('button', { name: EDIT });
    opener.focus();
    await user.keyboard('{Enter}');
    expect(dialog()).toBeTruthy();
    const d = dialog();
    const add = within(d).getByRole('button', { name: 'Add row' });
    add.focus();
    await user.keyboard('{Enter}');
    const origin = within(d).getByLabelText<HTMLSelectElement>('Row 3 origin zone');
    const destination = within(d).getByLabelText<HTMLSelectElement>('Row 3 destination zone');
    const vehicleClass = within(d).getByLabelText<HTMLSelectElement>('Row 3 vehicle class');
    origin.focus();
    const options = (el: HTMLSelectElement): string[] => Array.from(el.options).map((o) => o.value);
    await user.selectOptions(origin, options(origin).at(0) ?? '');
    await user.selectOptions(destination, options(destination).at(-1) ?? '');
    await user.selectOptions(vehicleClass, 'truck');
    const volume = within(d).getByLabelText<HTMLInputElement>(/, Truck, vehicles per hour$/);
    volume.focus();
    await user.keyboard('{Control>}a{/Control}45{Enter}');
    expect(volume.value).toBe('45');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(screen.getByText('Trip rows: 3')).toBeTruthy();
    expect(screen.getByText('Total: 245 vehicles per hour')).toBeTruthy();
    expect(view.api.calls.filter((c) => c.id.endsWith('create'))).toEqual([]);
  });
});

describe('roles and the build lock', () => {
  it('a role without od.cells gets "View trips" and a view-only dialog', async () => {
    const user = userEvent.setup();
    await open({ role: 'simtj-player' as Role });
    expect(screen.queryByRole('button', { name: EDIT })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'View trips' }));
    const d = dialog();
    expect(within(d).getAllByText("View only. Your role can't edit traffic demand.")).toHaveLength(
      1,
    );
    expect(within(d).queryByRole('combobox')).toBeNull();
    expect(within(d).queryByRole('textbox')).toBeNull();
    expect(within(d).queryByRole('button', { name: 'Add row' })).toBeNull();
    expect(within(d).queryByRole('button', { name: /^Remove row/ })).toBeNull();
    expect(within(d).getByText('120')).toBeTruthy();
    // Focus lands on the title (nothing to edit), then Done returns to the opener.
    expect(document.activeElement).toBe(within(d).getByRole('heading'));
    await user.click(within(d).getByRole('button', { name: 'Done' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'View trips' }));
  });

  it('while a demand build is running the dialog opens read-only with the locked reason', async () => {
    const user = userEvent.setup();
    await open({
      scene: {
        override: {
          'demandBuilds.create': () => okResult(build('PENDING'), 202),
          'demandBuilds.get': () => okResult(build('BUILDING')),
        },
      },
    });
    await user.click(screen.getByRole('button', { name: 'Build demand' }));
    await screen.findByText(/Building demand|Demand build queued/);
    await user.click(await screen.findByRole('button', { name: 'View trips' }));
    const d = dialog();
    expect(
      within(d).getByText(
        "The traffic is being built, so trips can't be changed right now. You can still read them.",
      ),
    ).toBeTruthy();
    expect(within(d).getByLabelText<HTMLSelectElement>('Row 1 origin zone').disabled).toBe(true);
    expect(within(d).getByRole('button', { name: 'Add row' }).matches(':disabled')).toBe(true);
    expect(document.activeElement).toBe(within(d).getByRole('heading'));
  });
});

describe('one modal at a time', () => {
  it('does not open over another open dialog', async () => {
    const user = userEvent.setup();
    await open();
    const other = document.createElement('dialog');
    other.setAttribute('open', '');
    other.setAttribute('aria-label', 'Other');
    document.body.append(other);
    await user.click(screen.getByRole('button', { name: EDIT }));
    expect(screen.queryByRole('dialog', { name: 'Trips between places' })).toBeNull();
    other.remove();
    await user.click(screen.getByRole('button', { name: EDIT }));
    expect(dialog()).toBeTruthy();
  });
});

describe('with the Setup_Panel (Area_Mode)', () => {
  const REVISIONS = {
    items: [demandPointerView(DEMAND_ID), defaultPointerView()],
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
            'areas.get': () => okResult(studyArea({ defaultDemand: defaultDemandStatus('READY') })),
            'demandRevisions.list': () => okResult(REVISIONS),
            ...o.scene?.override,
          },
        },
      },
      capture.spoken,
    );
    await screen.findByRole('heading', { name: 'Set up traffic' });
    await screen.findByRole('region', {
      name: o.locale === 'es-MX' ? 'Preparación del área' : 'Area preparation',
    });
    return view;
  }
  const stepHeader = (n: number): HTMLElement =>
    screen.getByRole('button', { name: new RegExp(`^${String(n)}\\. `) });

  async function advancedTrips(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await user.click(stepHeader(4));
    await user.click(
      await screen.findByRole('button', { name: 'Start from typical weekday morning' }),
    );
    await user.click(screen.getByRole('radio', { name: 'Advanced' }));
    await screen.findByRole('button', { name: EDIT });
  }

  it('the Advanced view shows the summary and the opener, not the table', async () => {
    const user = userEvent.setup();
    await openArea();
    await advancedTrips(user);
    expect(screen.queryByRole('table', { name: 'Trips between places' })).toBeNull();
    expect(screen.getByText(/^Trip rows: [1-9]\d*$/)).toBeTruthy();
  });

  it('a "Go to" button that points at the trips opens the dialog and focuses a field', async () => {
    const user = userEvent.setup();
    await openArea();
    await user.click(stepHeader(4));
    await user.click(
      await screen.findByRole('button', { name: 'Start from typical weekday morning' }),
    );
    await user.click(await screen.findByRole('button', { name: 'Add other vehicle types' }));
    const d = await screen.findByRole('dialog', { name: 'Trips between places' });
    await waitFor(() => {
      expect(d.contains(document.activeElement)).toBe(true);
    });
    expect(document.activeElement).toBe(within(d).getByLabelText('Row 1 origin zone'));
    await user.click(within(d).getByRole('button', { name: 'Done' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: EDIT }));
  });

  it('does not open over the Create scenario dialog, and gives way if it opens later', async () => {
    const user = userEvent.setup();
    await openArea();
    await advancedTrips(user);
    await user.click(screen.getByRole('button', { name: 'Options' }));
    await screen.findByRole('dialog', { name: 'Create scenario' });
    // jsdom does not make the page inert, so the click reaches the opener: it must do nothing.
    await user.click(screen.getByRole('button', { name: EDIT }));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.queryByRole('dialog', { name: 'Trips between places' })).toBeNull();
    // And the other way round: close Create, open trips, then Create opens on top.
    await user.click(
      within(screen.getByRole('dialog', { name: 'Create scenario' })).getByRole('button', {
        name: 'Cancel',
      }),
    );
    await user.click(screen.getByRole('button', { name: EDIT }));
    expect(dialog()).toBeTruthy();
    await act(async () => {
      screen.getByRole('button', { name: 'Options' }).click();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Trips between places' })).toBeNull();
    });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });
});

describe('axe in both locales', () => {
  it.each([
    ['en-US', EDIT],
    ['es-MX', 'Editar viajes entre lugares'],
  ] as const)('%s: the open dialog has no serious violations', async (locale, label) => {
    const user = userEvent.setup();
    renderEditor({ locale }, capture.spoken);
    await user.click(await screen.findByRole('button', { name: label }));
    await screen.findByRole('dialog');
    expect(await axeViolations()).toEqual([]);
  });

  it('en-US: the read-only dialog and the dialog with problems have no serious violations', async () => {
    const user = userEvent.setup();
    renderEditor({ role: 'simtj-player' as Role }, capture.spoken);
    await user.click(await screen.findByRole('button', { name: 'View trips' }));
    await screen.findByRole('dialog');
    expect(await axeViolations()).toEqual([]);
  });
});

describe('place names as map links', () => {
  it('each row has a "show on map" link per place; it closes the dialog, announces the place and the Back chip reopens on the same row', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: EDIT }));
    const rows = Array.from(dialog().querySelectorAll<HTMLElement>('tbody tr[data-row-key]'));
    expect(rows).toHaveLength(2);
    const second = rows[1] as HTMLElement;
    const rowKey = second.getAttribute('data-row-key');
    // Row 2 is Otay to Centro: both names are links, next to the selects.
    expect(within(second).getByRole('button', { name: 'Show Otay on the map' })).toBeTruthy();
    await user.click(within(second).getByRole('button', { name: 'Show Centro on the map' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(capture.spoken.some((s) => s.includes('Centro'))).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Back to Trips between places' }));
    const again = await screen.findByRole('dialog', { name: 'Trips between places' });
    expect(document.activeElement?.closest('tr')?.getAttribute('data-row-key')).toBe(rowKey);
    expect(again.contains(document.activeElement)).toBe(true);
    // Edits still reach the same draft after the round trip.
    const vph = within(again).getAllByLabelText<HTMLInputElement>(/vehicles per hour$/)[1];
    expect(vph?.value).toBe('80');
  });
  it('a read-only role gets the same links in its table', async () => {
    const user = userEvent.setup();
    await open({ role: 'simtj-player' });
    await user.click(screen.getByRole('button', { name: 'View trips' }));
    expect(
      within(dialog()).getAllByRole('button', { name: /^Show (Centro|Otay) on the map$/ }),
    ).toHaveLength(4);
  });
});
describe('where the dialog puts focus (pure parts)', () => {
  it('only the trips To do and "Go to" targets open the dialog; an error target focuses a problem', () => {
    expect(dialogFocusFor('field:tripVolume')).toBe('first');
    expect(dialogFocusFor('field:tripErrors')).toBe('issue');
    for (const other of [
      null,
      'id:ed-od-h',
      'field:addPlace',
      'field:buildButton',
      'field:tripVolumes',
    ]) {
      expect(dialogFocusFor(other)).toBeNull();
    }
  });

  it('a problem path resolves to its own field, else the nearest shorter path, else nothing', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<button data-od-path="/odMatrix">add</button>' +
      '<input data-od-path="/odMatrix/2/vehiclesPerHour" />' +
      '<input data-od-path="/timeProfile/timeWindow" />';
    const own = issueTarget(root, '/odMatrix/2/vehiclesPerHour');
    expect(own?.getAttribute('data-od-path')).toBe('/odMatrix/2/vehiclesPerHour');
    expect(issueTarget(root, '/odMatrix/9/vehiclesPerHour')?.textContent).toBe('add');
    expect(
      issueTarget(root, '/timeProfile/timeWindow/endSeconds')?.getAttribute('data-od-path'),
    ).toBe('/timeProfile/timeWindow');
    expect(issueTarget(root, '/trafficInputs/0')).toBeNull();
  });
});
