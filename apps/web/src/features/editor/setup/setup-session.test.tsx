// Steps 2 to 6 over the REAL session (no injected model): the zones and demand slices, the effects
// and the scripted Api_Client of the test harness. The answers of `zoneSets.create`,
// `demandBuilds.create` and `demandRevisions.get` are scripted values, labeled as such: this is a
// fixture test of the client, not an execution against the server.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useDispatch } from '../session/store';
import { AREA_ID, CORRELATION, PROJECT_ID } from '../testing/fixtures';
import { captureAnnouncements, okResult, renderEditor, type ScriptedApi } from '../testing/render';
import { SetupPanel } from './SetupPanel';

let restore: () => void = () => undefined;
let spoken: string[] = [];
beforeEach(() => {
  const c = captureAnnouncements();
  restore = c.restore;
  spoken = c.spoken;
});
afterEach(() => {
  cleanup();
  restore();
});

const POINTER = {
  schemaVersion: '1.0.0',
  projectId: PROJECT_ID,
  areaId: AREA_ID,
  zoneSetRevisionId: 'zones-0001',
  parentZoneSetRevisionId: null,
  networkRevisionId: 'net-unit-0001',
  manifestS3Key: 'k',
  manifestChecksum: `sha256:${'a'.repeat(64)}`,
  status: 'READY',
  createdBy: '11111111-1111-4111-8111-111111111111',
  createdAt: '2026-10-30T20:00:00Z',
};

const BUILD = {
  schemaVersion: '1.0.0',
  demandBuildId: 'dbuild-0001',
  projectId: PROJECT_ID,
  zoneSetRevisionId: 'zones-0001',
  networkRevisionId: 'net-unit-0001',
  inputsS3Key: 'k',
  status: 'READY',
  demandRevisionId: 'demand-0001',
  synthetic: true,
  dataLabel: 'SYNTHETIC DEMAND',
  createdBy: '11111111-1111-4111-8111-111111111111',
  correlationId: CORRELATION,
  createdAt: '2026-10-30T20:00:00Z',
};

const REVISION = {
  demandRevisionId: 'demand-0001',
  networkRevisionId: 'net-unit-0001',
  zoneSetRevisionId: 'zones-0001',
  synthetic: true,
  dataLabel: 'SYNTHETIC DEMAND',
  createdAt: '2026-10-30T20:01:00Z',
};

/** Test-only stand-in for a click on the map: selects a road segment. */
function SelectRoad(props: { readonly id: string }) {
  const dispatch = useDispatch();
  return (
    <button
      type="button"
      onClick={() => {
        dispatch({ type: 'select', selection: { kind: 'edge', id: props.id } });
      }}
    >
      test: select {props.id}
    </button>
  );
}

function show(role: 'simtj-admin' | 'simtj-player', override = {}) {
  return renderEditor({
    role,
    query: `areaId=${AREA_ID}`,
    view: (
      <>
        <SetupPanel mode="area" />
        <SelectRoad id="L" />
      </>
    ),
    scene: {
      override: {
        'zoneSets.create': () => okResult(POINTER, 201),
        'demandBuilds.create': () => okResult(BUILD, 202),
        'demandRevisions.get': () => okResult(REVISION),
        ...override,
      },
    },
  });
}

/** The place cards: the top-level items of the list (corner rows are nested items). */
const placeCards = (): HTMLElement[] =>
  Array.from(
    screen.getByRole('list', { name: 'Places in this study area' }).children,
  ) as HTMLElement[];

const calls = (api: ScriptedApi, id: string) => api.calls.filter((c) => c.id === id);

describe('Setup steps over the real session', () => {
  it('Places: add, link a selected road, save with one request, then the save is "nothing new"', async () => {
    const user = userEvent.setup();
    const { api } = show('simtj-admin');
    await user.click(await screen.findByRole('button', { name: 'Add your first place' }));
    expect(await screen.findByRole('heading', { name: 'Place 1' })).toBeTruthy();
    // the second place is outside the study area
    await user.click(screen.getByRole('button', { name: /Add place|Add a place at the center/ }));
    const cards = placeCards();
    expect(cards).toHaveLength(2);
    expect(within(cards[1] as HTMLElement).getAllByText('Outside, nearby').length).toBeGreaterThan(
      0,
    );
    // no road selected yet: the link is disabled with its reason beside it
    const link = within(cards[1] as HTMLElement).getByRole('button', {
      name: 'Use the selected road for Place 2',
    });
    expect((link as HTMLButtonElement).disabled).toBe(true);
    expect(within(cards[1] as HTMLElement).getByText(/Select a road on the map/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'test: select L' }));
    await waitFor(() => {
      expect((link as HTMLButtonElement).disabled).toBe(false);
    });
    await user.click(link);
    expect(within(cards[1] as HTMLElement).getAllByText(/Calle Segunda/).length).toBeGreaterThan(0);
    // unsaved warning, then one save request with the Idempotency-Key
    expect(screen.getByText('You have unsaved changes to your places.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save places' }));
    await waitFor(() => {
      expect(calls(api, 'zoneSets.create')).toHaveLength(1);
    });
    expect(calls(api, 'zoneSets.create')[0]?.idempotencyKey).toBeTruthy();
    await waitFor(() => {
      expect(spoken).toContain('Places saved.');
    });
    // Saving finishes step 2, so the panel moves on; reopening it shows nothing left to save.
    await user.click(await screen.findByRole('button', { name: /2\. Places/ }));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save places' }).disabled).toBe(
      true,
    );
    expect(screen.getByText('There is nothing new to save.')).toBeTruthy();
  });

  it('Places: a role without zones.manage sees no editing control and the earlier-visits note', async () => {
    show('simtj-player');
    expect(await screen.findByText(/An admin has not added places yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add your first place' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save places' })).toBeNull();
  });

  it('Places: says that places from earlier visits cannot be loaded yet', async () => {
    show('simtj-admin');
    expect(await screen.findByText(/Places saved in earlier visits cannot be loaded/)).toBeTruthy();
  });

  it('Places: a server error is shown on the card of the place by name', async () => {
    const user = userEvent.setup();
    show('simtj-admin', {
      'zoneSets.create': () => ({
        ok: false,
        error: {
          envelope: {
            code: 'VALIDATION_ERROR',
            message: 'server text that must never be shown',
            correlationId: CORRELATION,
            retryable: false,
            fieldErrors: [
              {
                path: '/zones/features/0/properties/name',
                code: 'DUPLICATE_ZONE_NAME',
                message: 'x',
              },
            ],
          },
          status: 400,
          source: 'server',
        },
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Add your first place' }));
    await user.click(await screen.findByRole('button', { name: 'Save places' }));
    expect(await screen.findByText('Place 1: Another place has the same name.')).toBeTruthy();
    expect(screen.queryByText(/server text that must never be shown/)).toBeNull();
  });

  it('Entrances, Trips, Build: marks a road, starts from starter values, builds, shows plain results', async () => {
    const user = userEvent.setup();
    const { api, logger } = show('simtj-admin');
    await user.click(await screen.findByRole('button', { name: 'Add your first place' }));
    await user.click(screen.getByRole('button', { name: /Add place|Add a place at the center/ }));
    await user.click(screen.getByRole('button', { name: 'test: select L' }));
    const second = placeCards()[1] as HTMLElement;
    await waitFor(() => {
      expect(
        within(second).getByRole<HTMLButtonElement>('button', {
          name: 'Use the selected road for Place 2',
        }).disabled,
      ).toBe(false);
    });
    await user.click(
      within(second).getByRole('button', { name: 'Use the selected road for Place 2' }),
    );
    await user.click(screen.getByRole('button', { name: 'Save places' }));
    await waitFor(() => {
      expect(calls(api, 'zoneSets.create')).toHaveLength(1);
    });

    // Step 3: mark the road as both entrance and exit.
    await user.click(await screen.findByRole('button', { name: /3\. Entrances and exits/ }));
    const group = await screen.findByRole('region', { name: 'Place 2' });
    await user.click(within(group).getByRole('radio', { name: 'Both' }));
    expect(within(group).getByText('1 entrances, 1 exits')).toBeTruthy();

    // Step 4: starter values, labeled as example assumptions.
    await user.click(await screen.findByRole('button', { name: /4\. Trips/ }));
    await user.click(
      await screen.findByRole('button', { name: 'Start from typical weekday morning' }),
    );
    expect(
      await screen.findByText('Example assumptions, synthetic. Change them to fit your case.'),
    ).toBeTruthy();
    expect(screen.getByText(/About \d+ trips over 1 hours/)).toBeTruthy();

    // Step 5: build. The request holds the five fields; the result is in plain words.
    await user.click(await screen.findByRole('button', { name: /5\. Build traffic/ }));
    await user.click(await screen.findByRole('button', { name: 'Build traffic' }));
    await waitFor(() => {
      expect(calls(api, 'demandBuilds.create')).toHaveLength(1);
    });
    const body = calls(api, 'demandBuilds.create')[0]?.body as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual([
      'odMatrix',
      'seed',
      'timeProfile',
      'trafficInputs',
      'zoneSetRevisionId',
    ]);
    expect(body['zoneSetRevisionId']).toBe('zones-0001');
    expect((await screen.findAllByText('Traffic ready')).length).toBeGreaterThan(0);
    expect(calls(api, 'demandRevisions.get')).toHaveLength(1);
    expect(screen.getByText(/trips were requested/)).toBeTruthy();
    expect(screen.getByText(/does not show how many of them have a possible route/)).toBeTruthy();

    // Step 6: the traffic setup is offered; creating is not available and says why.
    await user.click(await screen.findByRole('button', { name: /6\. Create scenario/ }));
    await user.type(await screen.findByLabelText('Scenario name'), 'Mi escenario');
    const create = await screen.findByRole('button', { name: 'Create scenario' });
    expect((create as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/not available in this build yet/)).toBeTruthy();
    // The traffic setup is labeled synthetic wherever it is named (R2.8, R9.9).
    expect(screen.getAllByText(/SYNTHETIC DEMAND/).length).toBeGreaterThan(0);

    // Logs carry step names, ids and counts only: no place or street names, volumes, URLs or the
    // scenario name (R11.6).
    const text = JSON.stringify(logger.entries);
    expect(logger.entries.some((e) => e.event === 'editor.zones.saved')).toBe(true);
    expect(logger.entries.some((e) => e.event === 'editor.demand.build.started')).toBe(true);
    expect(logger.entries.some((e) => e.event === 'editor.demand.build.ready')).toBe(true);
    for (const forbidden of [
      'Place 1',
      'Place 2',
      'Calle Segunda',
      'Mi escenario',
      'https://',
      'vehiclesPerHour',
    ]) {
      expect(text, forbidden).not.toContain(forbidden);
    }
  });

  it('Build: a failed build reads as failed, with a button to the step that fixes it', async () => {
    const user = userEvent.setup();
    show('simtj-admin', {
      'demandBuilds.create': () =>
        okResult(
          {
            ...BUILD,
            status: 'FAILED',
            demandRevisionId: undefined,
            failure: { code: 'DEMAND_TRIP_CAP_EXCEEDED', message: 'x', retryable: false },
          },
          202,
        ),
    });
    await user.click(await screen.findByRole('button', { name: 'Add your first place' }));
    await user.click(screen.getByRole('button', { name: /Add place|Add a place at the center/ }));
    await user.click(screen.getByRole('button', { name: 'test: select L' }));
    const second = placeCards()[1] as HTMLElement;
    await waitFor(() => {
      expect(
        within(second).getByRole<HTMLButtonElement>('button', {
          name: 'Use the selected road for Place 2',
        }).disabled,
      ).toBe(false);
    });
    await user.click(
      within(second).getByRole('button', { name: 'Use the selected road for Place 2' }),
    );
    await user.click(screen.getByRole('button', { name: 'Save places' }));
    await user.click(await screen.findByRole('button', { name: /3\. Entrances and exits/ }));
    await user.click(
      within(await screen.findByRole('region', { name: 'Place 2' })).getByRole('radio', {
        name: 'Both',
      }),
    );
    await user.click(await screen.findByRole('button', { name: /4\. Trips/ }));
    await user.click(
      await screen.findByRole('button', { name: 'Start from typical weekday morning' }),
    );
    await user.click(await screen.findByRole('button', { name: /5\. Build traffic/ }));
    await user.click(await screen.findByRole('button', { name: 'Build traffic' }));
    expect(await screen.findByText('Traffic could not be built.')).toBeTruthy();
    expect(screen.queryByText('Traffic ready')).toBeNull();
    expect(screen.getByRole('button', { name: /Go to Trips/ })).toBeTruthy();
  });
});
