// Task 18.22: demand component tests (Requirements 21.7, 22.24, 22.25, 22.28, 22.36 (component
// part), 24.10 to 24.12, 24.16) behind a scripted Api_Client (a labeled fake). The Zona Río demand
// and zone fixtures (fixtures/zona-rio, read-only) drive the desire line and OD table examples.
import { readFileSync } from 'node:fs';
import { ROLES, authorize, parseContract, type Role } from '@simtj/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEMAND_ID,
  NET_ID,
  PROJECT_ID,
  SCENARIO_ID,
  scenarioVersion,
  zonePointer,
} from '../testing/fixtures';
import {
  captureAnnouncements,
  errorResult,
  okResult,
  renderEditor,
  type EditorRender,
  type RenderOptions,
} from '../testing/render';

import { closeDialog, markOnlyRoad, openEntrances } from '../testing/entrances';
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
});

const can = (role: Role, permission: 'demand.edit'): boolean =>
  authorize({ role, permission, isProjectMember: true, isRunCreator: false }).allowed;

async function open(o: RenderOptions = {}): Promise<EditorRender> {
  const view = renderEditor(o, capture.spoken);
  await screen.findByRole('heading', { name: 'Trips between places' });
  return view;
}

function build(status: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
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
    ...extra,
  };
}

describe('Feature: 2d-editor demand panels per role (Requirements 21.7, 22.28, 24.2 to 24.4, 24.16)', () => {
  it.each(ROLES)(
    '%s: banner and current demand always; editors and the switch only with demand.edit',
    async (role) => {
      await open({ role });
      const allowed = can(role, 'demand.edit');
      // Synthetic_Demand_Banner and "Current demand" for every role (22.19, 24.2).
      expect(screen.getAllByText('SYNTHETIC DEMAND').length).toBeGreaterThan(0);
      expect(screen.getByText(`Current demand: ${DEMAND_ID} (synthetic)`)).toBeTruthy();
      // Demand_Switch_Control (24.3, 24.4).
      expect(screen.queryByRole('button', { name: 'Change traffic setup' }) !== null).toBe(allowed);
      // Traffic_Input_Editor (21.3, 21.7).
      // The entrances and exits summary is inline; the choices are in its dialog (radios only with demand.edit).
      const entrances = await openEntrances(userEvent.setup(), !allowed);
      expect(within(entrances).queryByRole('radio', { name: 'Enter' }) !== null).toBe(allowed);
      if (!allowed) expect(within(entrances).getByText(/Cars enter and leave here/)).toBeTruthy();
      await closeDialog(userEvent.setup(), entrances);
      // OD_Table_Editor (22.28): the summary is inline for every role; the table is in the dialog,
      // with inputs only with demand.edit and text cells otherwise.
      const opener = screen.getByRole('button', {
        name: allowed ? 'Edit trips between places' : 'View trips',
      });
      expect(screen.getByText('Trip rows: 2')).toBeTruthy();
      expect(screen.queryByRole('table', { name: 'Trips between places' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Build demand' }) !== null).toBe(allowed);
      await userEvent.setup().click(opener);
      const dialog = await screen.findByRole('dialog', { name: 'Trips between places' });
      const vph = within(dialog).queryByLabelText('Centro to Otay, Car, vehicles per hour');
      expect(vph !== null).toBe(allowed);
      expect(within(dialog).queryByRole('button', { name: 'Add row' }) !== null).toBe(allowed);
      if (!allowed) {
        expect(
          screen.getAllByText("View only. Your role can't edit traffic demand.").length,
        ).toBeGreaterThan(0);
        const table = within(dialog).getByRole('table', { name: 'Trips between places' });
        expect(within(table).getByText('120')).toBeTruthy();
      }
      expect(
        within(dialog).getByText('Total for Car: 200 vehicles per hour, 200 trips in the window'),
      ).toBeTruthy();
    },
  );
});

describe('Feature: 2d-editor demand build (Requirements 22.20 to 22.26)', () => {
  it('"Build demand" is disabled with the error count while the draft has errors (22.20)', async () => {
    const user = userEvent.setup();
    await open();
    await markOnlyRoad(user, 'Not used');
    const button = screen.getByRole('button', { name: 'Build demand' });
    await waitFor(() => {
      expect(button.matches(':disabled')).toBe(true);
    });
    expect(screen.getByText(/^ ?Fix 2 errors before building demand\.$/)).toBeTruthy();
    expect(screen.getByText(/Otay has no road segment where traffic enters\./)).toBeTruthy();
  });

  it('202 then a poll to READY sends exactly the draft once and offers the revision to the switch (22.21, 22.22, 22.26)', async () => {
    const user = userEvent.setup();
    const view = await open({
      scene: {
        override: {
          'demandBuilds.create': () => okResult(build('PENDING'), 202),
          'demandBuilds.get': () =>
            okResult(build('READY', { demandRevisionId: 'demand-test0002' })),
          'demandRevisions.list': () => okResult({ items: [], nextCursor: null }),
        },
      },
    });
    await user.click(screen.getByRole('button', { name: 'Build demand' }));
    const sent = view.api.calls.filter((c) => c.id === 'demandBuilds.create');
    expect(sent).toHaveLength(1);
    expect(Object.keys(sent[0]?.body as object).sort()).toEqual([
      'odMatrix',
      'seed',
      'timeProfile',
      'trafficInputs',
      'zoneSetRevisionId',
    ]);
    expect(parseContract('CreateDemandBuildRequest', sent[0]?.body).ok).toBe(true);
    expect(
      await screen.findByText('Traffic setup demand-test0002 ready', {}, { timeout: 5000 }),
    ).toBeTruthy();
    expect(capture.spoken).toEqual(
      expect.arrayContaining(['Demand build queued', 'Traffic setup demand-test0002 ready']),
    );
    await user.click(screen.getByRole('button', { name: 'Change traffic setup' }));
    expect(await screen.findByRole('radio', { name: 'demand-test0002 (synthetic)' })).toBeTruthy();
  });

  it('a FAILED build shows the code and the trip-cap message (22.24)', async () => {
    const user = userEvent.setup();
    await open({
      scene: {
        override: {
          'demandBuilds.create': () =>
            okResult(
              build('FAILED', {
                failure: { code: 'DEMAND_TRIP_CAP_EXCEEDED', message: 'x', retryable: false },
              }),
              202,
            ),
        },
      },
    });
    await user.click(screen.getByRole('button', { name: 'Build demand' }));
    expect(await screen.findByText('Demand build failed: DEMAND_TRIP_CAP_EXCEEDED')).toBeTruthy();
    expect(
      screen.getByText('The OD table creates too many trips. Lower some volumes.'),
    ).toBeTruthy();
  });

  it.each([
    ['ZONE_SET_NOT_READY', 409],
    ['OD_BUS_NOT_ALLOWED', 400],
  ] as const)(
    'a %s envelope shows the Error_Presenter copy and keeps the draft (22.25)',
    async (code, status) => {
      const user = userEvent.setup();
      await open({
        scene: { override: { 'demandBuilds.create': () => errorResult(code, { status }) } },
      });
      await user.click(screen.getByRole('button', { name: 'Build demand' }));
      expect(await screen.findByText(/Reference:/)).toBeTruthy();
      if (code === 'OD_BUS_NOT_ALLOWED') {
        expect(
          screen.getAllByText(/buses come from scenario transit lines/).length,
        ).toBeGreaterThan(0);
      } else {
        expect(screen.getByText('The zones are not ready yet.')).toBeTruthy();
      }
      // The draft is kept: the trips dialog still shows the volume.
      await user.click(screen.getByRole('button', { name: 'Edit trips between places' }));
      expect(
        screen.getByLabelText<HTMLInputElement>('Centro to Otay, Car, vehicles per hour').value,
      ).toBe('120');
    },
  );
});

describe('Feature: 2d-editor demand switch (Requirement 24)', () => {
  const REVISIONS = {
    items: [
      {
        demandRevisionId: DEMAND_ID,
        networkRevisionId: NET_ID,
        zoneSetRevisionId: 'zones-test0001',
        synthetic: true,
        dataLabel: 'SYNTHETIC_DEMAND',
        createdAt: '2026-10-30T20:00:00Z',
      },
      {
        demandRevisionId: 'demand-test0002',
        networkRevisionId: NET_ID,
        zoneSetRevisionId: 'zones-test0001',
        synthetic: true,
        dataLabel: 'SYNTHETIC_DEMAND',
        createdAt: '2026-10-31T20:00:00Z',
      },
    ],
    nextCursor: null,
  };

  async function confirmSwitch(view: EditorRender): Promise<void> {
    const user = userEvent.setup();
    const opener = screen.getByRole('button', { name: 'Change traffic setup' });
    await user.click(opener);
    // The current revision is not offered (24.3); the warning is shown before anything is sent (24.5).
    expect(await screen.findByRole('radio', { name: 'demand-test0002 (synthetic)' })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: `${DEMAND_ID} (synthetic)` })).toBeNull();
    expect(
      screen.getAllByText(
        'Runs with different traffic setups are not comparable as street-change results.',
      ).length,
    ).toBeGreaterThan(0);
    await user.click(screen.getByRole('radio', { name: 'demand-test0002 (synthetic)' }));
    await user.click(screen.getByRole('button', { name: 'Switch demand' }));
    const dialog = await screen.findByRole('alertdialog');
    // "Cancel" is focused by default (24.6).
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(view.api.calls.some((c) => c.id === 'versions.demandSwitch')).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Switch demand' }));
  }

  it('sends { expectedHeadVersionId, demandRevisionId } with one key; success loads the new version (24.8, 24.9)', async () => {
    const view = await open({
      scene: {
        override: {
          'demandRevisions.list': () => okResult(REVISIONS),
          'versions.demandSwitch': () =>
            okResult({ ...scenarioVersion('v000002'), demandRevisionId: 'demand-test0002' }, 201),
        },
      },
    });
    await confirmSwitch(view);
    const sent = view.api.calls.filter((c) => c.id === 'versions.demandSwitch');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.params).toEqual({
      projectId: PROJECT_ID,
      scenarioId: SCENARIO_ID,
      versionId: 'v000001',
    });
    expect(sent[0]?.body).toEqual({
      expectedHeadVersionId: 'v000001',
      demandRevisionId: 'demand-test0002',
    });
    expect(sent[0]?.idempotencyKey).toMatch(/.+/);
    await waitFor(() => {
      expect(capture.spoken).toContain(
        'Switched to traffic setup demand-test0002 in version v000002.',
      );
    });
    expect(await screen.findByText('Current demand: demand-test0002 (synthetic)')).toBeTruthy();
    const list = view.api.calls.find((c) => c.id === 'demandRevisions.list');
    expect(list).toBeDefined();
  });

  it('DEMAND_REVISION_UNCHANGED shows its message with the reference (24.10)', async () => {
    const view = await open({
      scene: {
        override: {
          'demandRevisions.list': () => okResult(REVISIONS),
          'versions.demandSwitch': () =>
            errorResult('VALIDATION_ERROR', {
              status: 400,
              fieldErrors: [
                { path: '/demandRevisionId', code: 'DEMAND_REVISION_UNCHANGED', message: 'x' },
              ],
            }),
        },
      },
    });
    await confirmSwitch(view);
    expect(await screen.findByText('This version already uses that demand revision.')).toBeTruthy();
    expect(screen.getByText(/Reference:/)).toBeTruthy();
    expect(screen.getByText(`Current demand: ${DEMAND_ID} (synthetic)`)).toBeTruthy();
  });

  it('VERSION_CONFLICT shows the copy and offers "Reload latest version" (24.11)', async () => {
    const view = await open({
      scene: {
        override: {
          'demandRevisions.list': () => okResult(REVISIONS),
          'versions.demandSwitch': () => errorResult('VERSION_CONFLICT', { status: 409 }),
        },
      },
    });
    await confirmSwitch(view);
    expect(await screen.findByRole('button', { name: 'Reload latest version' })).toBeTruthy();
    expect(screen.getByText(/Reference:/)).toBeTruthy();
  });

  it('"Change traffic setup" is disabled while street changes are unsaved (24.7)', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('option', { name: /^Road segment: Avenida Revolución/ }));
    await user.click(screen.getByRole('radio', { name: 'One-way (forward)' }));
    const opener = screen.getByRole('button', { name: 'Change traffic setup' });
    expect(opener.matches(':disabled')).toBe(true);
    expect(
      document.getElementById(opener.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toContain('Save your street changes before changing demand.');
  });
});

describe('Feature: 2d-editor desire lines and OD table on the Zona Río demand fixture (Requirement 23)', () => {
  const DIR = `${process.cwd()}/../../fixtures/zona-rio`;
  const zonesRaw = JSON.parse(readFileSync(`${DIR}/zones/zones.geojson`, 'utf8')) as Record<
    string,
    unknown
  >;
  const zonesManifest = JSON.parse(readFileSync(`${DIR}/zones/manifest.json`, 'utf8')) as Record<
    string,
    unknown
  >;
  const odInputs = JSON.parse(readFileSync(`${DIR}/demand/od-inputs.json`, 'utf8')) as {
    odMatrix: Array<{
      originZoneId: string;
      destinationZoneId: string;
      vehicleClass: string;
      vehiclesPerHour: number;
    }>;
  };
  const ZID = zonesRaw['zoneSetRevisionId'] as string;
  const zoneScene: RenderOptions = {
    role: 'simtj-player',
    scene: {
      override: {
        'zoneSets.list': () => okResult({ items: [zonePointer(ZID)], nextCursor: null }),
        'zoneSets.get': () =>
          okResult({
            pointer: zonePointer(ZID),
            manifest: { ...zonesManifest, networkRevisionId: NET_ID },
          }),
        'demandRevisions.get': () =>
          okResult({
            demandRevisionId: DEMAND_ID,
            networkRevisionId: NET_ID,
            zoneSetRevisionId: ZID,
            synthetic: true,
            dataLabel: 'SYNTHETIC_DEMAND',
            createdAt: '2026-11-08T00:00:00Z',
          }),
      },
      fetchBodies: { zonesGeojson: { ...zonesRaw, networkRevisionId: NET_ID }, odInputs },
    },
  };

  it('the OD table and the Desire_Line_Table show the fixture volumes, sorted and conserved (23.1, 23.7, 23.8)', async () => {
    const user = userEvent.setup();
    await open(zoneScene);
    const names = new Map(
      (zonesRaw['features'] as Array<{ properties: { zoneId: string; name: string } }>).map((f) => [
        f.properties.zoneId,
        f.properties.name,
      ]),
    );
    expect(screen.getByText(`Trip rows: ${String(odInputs.odMatrix.length)}`)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'View trips' }));
    const od = await screen.findByRole('table', { name: 'Trips between places' });
    expect(within(od).getAllByRole('row')).toHaveLength(odInputs.odMatrix.length + 1);
    await user.click(screen.getByRole('button', { name: 'Done' }));
    // The side column is a summary with the busiest pairs; the sortable table is in a dialog.
    expect(screen.queryByRole('table', { name: 'Desire lines' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'See all trips on the map' }));
    const desireDialog = await screen.findByRole('dialog', { name: 'Trips on the map' });
    const desire = within(desireDialog).getByRole('table', { name: 'Desire lines' });
    // One row per ordered pair: the fixture's truck and passenger cells on one pair sum (23.1).
    const pairs = new Map<string, number>();
    for (const c of odInputs.odMatrix) {
      if (c.originZoneId === c.destinationZoneId) continue;
      const k = `${names.get(c.originZoneId) ?? ''}|${names.get(c.destinationZoneId) ?? ''}`;
      pairs.set(k, (pairs.get(k) ?? 0) + c.vehiclesPerHour);
    }
    const bodyRows = within(desire).getAllByRole('row').slice(1);
    expect(bodyRows).toHaveLength(pairs.size);
    const volumes = bodyRows.map((r) => Number(within(r).getAllByRole('cell')[2]?.textContent));
    // Sorted by volume, descending by default.
    expect([...volumes].sort((a, b) => b - a)).toEqual(volumes);
    expect(volumes.reduce((a, b) => a + b, 0)).toBe([...pairs.values()].reduce((a, b) => a + b, 0));
    // Enter or Space on a header toggles the order (23.8).
    const header = within(desire).getByRole('button', { name: /Vehicles per hour/ });
    header.focus();
    await user.keyboard('{Enter}');
    const after = within(desire)
      .getAllByRole('row')
      .slice(1)
      .map((r) => Number(within(r).getAllByRole('cell')[2]?.textContent));
    expect(after).toEqual([...volumes].reverse().sort((a, b) => a - b));
    // The pair's name is a map link: it highlights the line, announces it (23.11) and closes the dialog.
    const first = within(desire).getAllByRole('row')[1];
    await user.click(within(first as HTMLElement).getAllByRole('button')[0] as HTMLElement);
    expect(capture.spoken.some((s) => s.startsWith('Desire line '))).toBe(true);
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Trips on the map' })).toBeNull();
    });
    expect(screen.getByRole('button', { name: 'Back to Trips on the map' })).toBeTruthy();
    // Read-only for every role, and labeled as assumed volumes (23.5).
    expect(
      screen.getAllByText(
        'Assumed volumes from the trips between places, not simulated or observed.',
      ).length,
    ).toBeGreaterThan(0);
  });

  it('the "Vehicle classes shown" filter removes the truck volume from the table (23.10)', async () => {
    const user = userEvent.setup();
    await open(zoneScene);
    const total = async (): Promise<number> => {
      await user.click(screen.getByRole('button', { name: 'See all trips on the map' }));
      const dialog = await screen.findByRole('dialog', { name: 'Trips on the map' });
      const sum = within(within(dialog).getByRole('table', { name: 'Desire lines' }))
        .getAllByRole('row')
        .slice(1)
        .reduce((s, r) => s + Number(within(r).getAllByRole('cell')[2]?.textContent), 0);
      await user.click(within(dialog).getByRole('button', { name: 'Done' }));
      return sum;
    };
    const before = await total();
    const trucks = odInputs.odMatrix.filter(
      (c) => c.vehicleClass === 'truck' && c.originZoneId !== c.destinationZoneId,
    );
    await user.click(screen.getByRole('checkbox', { name: 'Truck' }));
    expect(await total()).toBe(before - trucks.reduce((s, c) => s + c.vehiclesPerHour, 0));
  });
});
