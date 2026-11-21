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
    // The browser cannot read zone sets back, so the empty list says only what this visit shows.
    expect(await screen.findByText(/^No places are shown\./)).toBeTruthy();
    expect(screen.queryByText(/An admin has not added places yet/)).toBeNull();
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
    // The label is read from the session (starter cells not typed by the user), so it is still
    // there after leaving the step and coming back (R6.5).
    await user.click(screen.getByRole('button', { name: /3\. Entrances and exits/ }));
    expect(
      screen.queryByText('Example assumptions, synthetic. Change them to fit your case.'),
    ).toBeNull();
    await user.click(screen.getByRole('button', { name: /4\. Trips/ }));
    expect(
      await screen.findByText('Example assumptions, synthetic. Change them to fit your case.'),
    ).toBeTruthy();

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
    // The reason beside the button, and the To do item, both say creating is not available.
    expect(screen.getByText(/answer format for it is not defined/)).toBeTruthy();
    expect(
      screen.getByText('Creating a scenario from here is not available in this build yet.'),
    ).toBeTruthy();
    expect(screen.queryByText('Name your scenario and create it.')).toBeNull();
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
    // "Go to Trips" is wired through the real useSetupModel and SetupPanel (R7.5): it is enabled,
    // opens the Trips step and moves focus to its heading.
    const goTo = screen.getByRole<HTMLButtonElement>('button', { name: /Go to Trips/ });
    expect(goTo.disabled).toBe(false);
    await user.click(goTo);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /4\. Trips/ }).getAttribute('aria-expanded')).toBe(
        'true',
      );
    });
    expect(document.activeElement?.id).toBe('ed-setup-step-trips');
  });
});

// --- PR #162 review fixes over the real session (findings 1, 7, 8) ---

/** Places saved, the outside road marked both ways, starter trips: the Build step is next. */
async function readyToBuild(user: ReturnType<typeof userEvent.setup>): Promise<void> {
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
}

describe('Setup review fixes over the real session', () => {
  it('Places are read-only while a build is in flight (R7.3)', async () => {
    const user = userEvent.setup();
    // The build stays PENDING: its next status read is 2 s away, after this test ends.
    show('simtj-admin', {
      'demandBuilds.create': () =>
        okResult({ ...BUILD, status: 'PENDING', demandRevisionId: undefined }, 202),
    });
    await readyToBuild(user);
    await user.click(await screen.findByRole('button', { name: 'Build traffic' }));
    expect((await screen.findAllByText(/Building traffic/)).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: /2\. Places/ }));
    expect(
      await screen.findByText('Places cannot change while traffic is being built.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save places' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete Place 1' })).toBeNull();
    expect(screen.queryByLabelText('Place name')).toBeNull();
    // Showing a place on the map is still possible.
    expect(screen.getByRole('button', { name: 'Show Place 1 on the map' })).toBeTruthy();
  });

  it('To do "Go" focuses the named field: the exit of one place, and the trip numbers (R10.1)', async () => {
    const user = userEvent.setup();
    show('simtj-admin');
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
    // Cars only enter at Place 2; the Trips step is next.
    await user.click(await screen.findByRole('button', { name: /3\. Entrances and exits/ }));
    const group = await screen.findByRole('region', { name: 'Place 2' });
    for (const radio of within(group).getAllByRole('radio', { name: 'Cars enter here' })) {
      await user.click(radio);
    }
    // "Enter trips" points at the trip numbers: the starter choice while the draft is empty.
    const todo = screen.getByRole('group', { name: 'To do' });
    const tripsItem = within(todo).getByText('Enter how many vehicles travel between places.');
    await user.click(
      within(tripsItem.closest('li') as HTMLElement).getByRole('button', { name: 'Go' }),
    );
    await waitFor(() => {
      expect(document.activeElement?.getAttribute('data-setup-field')).toBe('tripVolume');
    });
    await user.click(screen.getByRole('button', { name: 'Start from typical weekday morning' }));
    // Starter trips go both ways, so Place 2 now lacks an exit: its item focuses its row heading.
    const exitItem = await within(todo).findByText(
      'No cars can go to Place 2 yet. Mark at least one exit.',
    );
    await user.click(
      within(exitItem.closest('li') as HTMLElement).getByRole('button', { name: 'Go' }),
    );
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Place 2');
    });
    expect(document.activeElement?.getAttribute('data-setup-field')).toMatch(/(^| )exit:\S+/);
  });

  it('READY without a demand revision reads as failed with its reference, never as built', async () => {
    const user = userEvent.setup();
    const { api } = show('simtj-admin', {
      'demandBuilds.create': () =>
        okResult({ ...BUILD, status: 'READY', demandRevisionId: undefined }, 202),
    });
    await readyToBuild(user);
    await user.click(await screen.findByRole('button', { name: 'Build traffic' }));
    expect(await screen.findByText('Traffic could not be built.')).toBeTruthy();
    expect(screen.getByText(new RegExp(CORRELATION))).toBeTruthy();
    expect(screen.queryByText('Traffic ready')).toBeNull();
    expect(calls(api, 'demandRevisions.get')).toHaveLength(0);
    // Editing is unlocked and a new build can start.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Build traffic' }).disabled).toBe(
      false,
    );
  });
});
