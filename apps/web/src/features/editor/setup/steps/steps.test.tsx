// Component tests of the step views over an injected model (scenario-setup-ux R4 to R8). The real
// zones and demand slices do not exist yet, so these tests are the evidence for the views and are
// labeled as fixture-based: the model here is a test fixture, not session data.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState, type ReactElement } from 'react';
import { captureAnnouncements, renderEditor } from '../../testing/render';
import { UNAVAILABLE_MODEL, type SetupModel } from '../model/setup-model';
import { EMPTY_DRAFT, odKey, type DemandDraft, type PlaceVM } from '../model/types';
import { BuildStep } from './BuildStep';
import { CreateScenarioStep } from './CreateScenarioStep';
import { EntrancesStep } from './EntrancesStep';
import { PlacesStep } from './PlacesStep';
import { TripsStep } from './TripsStep';
let restore: () => void = () => undefined;
beforeEach(() => {
  restore = captureAnnouncements().restore;
});
afterEach(() => {
  cleanup();
  restore();
});
const west: PlaceVM = {
  zoneId: 'z-west',
  name: 'Acceso oeste',
  kind: 'SURROUNDING',
  gateways: [
    { edgeId: '32455914#0', zoneId: 'z-west', roadName: 'Calle Segunda', direction: 'SOURCE' },
    {
      edgeId: '32455909',
      zoneId: 'z-west',
      roadName: 'Unnamed road near Calle Primera',
      direction: null,
    },
  ],
};
const inside: PlaceVM = { zoneId: 'z-in', name: 'Zona Río', kind: 'INTERNAL', gateways: [] };
const north: PlaceVM = {
  zoneId: 'z-north',
  name: 'Acceso norte',
  kind: 'SURROUNDING',
  gateways: [],
};
const model = (over: Partial<SetupModel> = {}): SetupModel => ({
  ...UNAVAILABLE_MODEL,
  available: true,
  zoneSetRevisionId: 'zones-def-a7a0',
  places: [inside, west, north],
  hours: 3,
  maxTrips: 100_000,
  ...over,
});
function show(view: ReactElement, role: 'simtj-admin' | 'simtj-player' = 'simtj-admin') {
  return renderEditor({ role, view, query: 'view=studyArea' });
}
describe('PlacesStep (R4)', () => {
  it('shows cards with name, badge, summary and a warning chip; IDs only in Technical details', () => {
    const select = vi.fn();
    show(
      <PlacesStep
        model={model()}
        actions={{ selectPlace: select }}
        canManage
        selectedZoneId="z-west"
      />,
    );
    const list = screen.getByRole('list', { name: 'Places in this study area' });
    const cards = within(list).getAllByRole('listitem');
    expect(cards).toHaveLength(3);
    expect(within(cards[0] as HTMLElement).getByText('Inside study area')).toBeTruthy();
    expect(within(cards[1] as HTMLElement).getByText('Outside, nearby')).toBeTruthy();
    expect(within(cards[1] as HTMLElement).getByText('1 entrances, 0 exits')).toBeTruthy();
    // an outside place with no roads cannot start or end trips: warning, in words
    expect(within(cards[2] as HTMLElement).getByText(/cannot start or end trips/)).toBeTruthy();
    // the ID is not visible text outside the disclosure
    const idText = screen.getAllByText(/zones-def-a7a0/);
    for (const el of idText) expect(el.closest('details')).not.toBeNull();
  });
  it('selecting a card tells the actions which place', async () => {
    const select = vi.fn();
    show(<PlacesStep model={model()} actions={{ selectPlace: select }} canManage={false} />);
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Show Acceso oeste on the map' }));
    expect(select).toHaveBeenCalledWith('z-west');
  });
  it('empty state: admin sees "Add your first place" with a visible reason while drawing is stubbed', () => {
    show(<PlacesStep model={model({ places: [] })} actions={{}} canManage />);
    const button = screen.getByRole('button', { name: 'Add your first place' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(
      screen.getByText('Drawing places on the map is not available in this build yet.'),
    ).toBeTruthy();
  });
  it('empty state for a role without zones.manage: the sentence, no control (R4.6, R4.8)', () => {
    show(
      <PlacesStep model={model({ places: [] })} actions={{}} canManage={false} />,
      'simtj-player',
    );
    expect(screen.getByText('An admin has not added places yet.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add your first place' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add place' })).toBeNull();
  });
  it('a server error is shown on the card of that place, in words', () => {
    show(
      <PlacesStep
        model={model({
          zoneErrors: { 'z-west': { key: 'editor.setup.places.warning', params: {} } },
        })}
        actions={{}}
        canManage
      />,
    );
    expect(screen.getByRole('alert').textContent).toContain('Acceso oeste');
  });
  it('shows a labeled stub notice when the data slices are not loaded', () => {
    show(<PlacesStep model={UNAVAILABLE_MODEL} actions={{}} canManage />);
    expect(screen.getByText(/not loaded in this build yet/)).toBeTruthy();
  });
});
describe('EntrancesStep (R5)', () => {
  it('groups roads per outside place with counts and the missing-exit sentence', () => {
    show(<EntrancesStep model={model()} actions={{}} canEdit />);
    const group = screen.getByRole('region', { name: 'Acceso oeste' });
    expect(within(group).getByText('1 entrances, 0 exits')).toBeTruthy();
    expect(
      within(group).getByText('No cars can go to Acceso oeste yet. Mark at least one exit.'),
    ).toBeTruthy();
    // roads are named by street, never by raw ID, outside Technical details
    expect(within(group).getAllByText('Calle Segunda', { exact: false }).length).toBeGreaterThan(0);
    for (const el of screen.queryAllByText(/32455914#0/))
      expect(el.closest('details')).not.toBeNull();
  });
  it('the three-way choice calls the action with the choice and never says source or sink', async () => {
    const choose = vi.fn();
    show(<EntrancesStep model={model()} actions={{ chooseEntrance: choose }} canEdit />);
    const user = userEvent.setup();
    const fieldset = screen.getByRole('group', {
      name: 'How cars use Unnamed road near Calle Primera',
    });
    await user.click(within(fieldset).getByRole('radio', { name: 'Cars leave here' }));
    expect(choose).toHaveBeenCalledWith('32455909', 'z-west', 'leave');
    const visible = document.body.textContent;
    const withoutDetails = Array.from(document.querySelectorAll('details'))
      .map((d) => d.textContent)
      .reduce((text, d) => text.replace(d, ''), visible);
    expect(withoutDetails).not.toMatch(/\b(source|sink)\b/i);
  });
  it('without demand.edit the choice is text, with no radio (R5.7)', () => {
    show(<EntrancesStep model={model()} actions={{}} canEdit={false} />, 'simtj-player');
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.getByText('Calle Segunda: Cars enter here')).toBeTruthy();
  });
  it('is read-only while a build is in flight', () => {
    show(<EntrancesStep model={model()} actions={{}} canEdit locked />);
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
  });
});
describe('TripsStep (R6)', () => {
  const draft = (cells: DemandDraft['odMatrix']): DemandDraft => ({
    ...EMPTY_DRAFT,
    odMatrix: cells,
  });
  it('Simple view: one number field per destination place, writes a passenger cell', async () => {
    const change = vi.fn();
    show(<TripsStep model={model()} actions={{ changeDraft: change }} canEdit />);
    const user = userEvent.setup();
    expect(screen.getByRole('heading', { name: 'Trips from Zona Río' })).toBeTruthy();
    const field = screen.getByLabelText('Cars from Zona Río to Acceso oeste: vehicles per hour');
    await user.clear(field);
    await user.type(field, '120');
    const last = change.mock.calls.at(-1) as [DemandDraft, string[]];
    expect(last[0].odMatrix).toEqual([
      {
        originZoneId: 'z-in',
        destinationZoneId: 'z-west',
        vehicleClass: 'passenger',
        vehiclesPerHour: 120,
      },
    ]);
    expect(screen.getByText('Buses come from transit routes you edit on the map.')).toBeTruthy();
  });
  it('shows validation next to the exact field and does not write an invalid value', async () => {
    const change = vi.fn();
    show(<TripsStep model={model()} actions={{ changeDraft: change }} canEdit />);
    const user = userEvent.setup();
    const field = screen.getByLabelText('Cars from Zona Río to Acceso oeste: vehicles per hour');
    await user.clear(field);
    change.mockClear();
    await user.type(field, '1.5');
    expect(screen.getByText('Enter a whole number of vehicles per hour.')).toBeTruthy();
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(
      change.mock.calls.every((c) => (c[0] as DemandDraft).odMatrix[0]?.vehiclesPerHour !== 1.5),
    ).toBe(true);
    await user.clear(field);
    await user.type(field, '99999');
    expect(screen.getByText('Vehicles per hour cannot be more than 10000.')).toBeTruthy();
  });
  it('Simple, then Advanced, then Simple keeps the draft (the views share one model)', async () => {
    const m = model({
      draft: draft([
        {
          originZoneId: 'z-in',
          destinationZoneId: 'z-west',
          vehicleClass: 'passenger',
          vehiclesPerHour: 40,
        },
        {
          originZoneId: 'z-in',
          destinationZoneId: 'z-north',
          vehicleClass: 'truck',
          vehiclesPerHour: 5,
        },
      ]),
    });
    show(<TripsStep model={m} actions={{ changeDraft: vi.fn() }} canEdit />);
    const user = userEvent.setup();
    expect(screen.getByText('To Acceso norte: Edited in Advanced')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Advanced' }));
    const table = screen.getByRole('table', { name: 'Trips between places, every vehicle type' });
    expect(within(table).getAllByRole('row')).toHaveLength(3); // header and two cells
    expect(within(table).getByText('Trucks')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Simple' }));
    expect(
      screen.getByLabelText<HTMLInputElement>(
        'Cars from Zona Río to Acceso oeste: vehicles per hour',
      ).value,
    ).toBe('40');
  });
  it('offers starter values only when empty, labeled as example assumptions', async () => {
    const change = vi.fn();
    const label = 'Example assumptions, synthetic. Change them to fit your case.';
    // The label is derived from the model (starter cells not in `edited`), so the harness feeds
    // the changed draft back as the session would.
    function Harness(): ReactElement {
      const [m, setM] = useState(model());
      return (
        <TripsStep
          model={m}
          actions={{
            changeDraft: (next, edited) => {
              change(next, edited);
              setM(model({ draft: next, edited }));
            },
          }}
          canEdit
        />
      );
    }
    show(<Harness />);
    expect(screen.queryByText(label)).toBeNull();
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Start from typical weekday morning' }));
    const next = (change.mock.calls[0] as [DemandDraft])[0];
    expect(next.odMatrix.length).toBeGreaterThan(0);
    expect(next.odMatrix.every((c) => c.vehicleClass === 'passenger')).toBe(true);
    expect(screen.getByText(label)).toBeTruthy();
  });
  it('labels starter values from the model alone: shown with unedited cells, gone once all are typed', () => {
    const label = 'Example assumptions, synthetic. Change them to fit your case.';
    const cell = {
      originZoneId: 'z-in',
      destinationZoneId: 'z-west',
      vehicleClass: 'passenger' as const,
      vehiclesPerHour: 60,
    };
    const first = show(
      <TripsStep model={model({ draft: draft([cell]), edited: [] })} actions={{}} canEdit />,
    );
    expect(screen.getByText(label)).toBeTruthy();
    first.unmount();
    show(
      <TripsStep
        model={model({ draft: draft([cell]), edited: [odKey(cell)] })}
        actions={{}}
        canEdit
      />,
    );
    expect(screen.queryByText(label)).toBeNull();
  });
  it('does not offer starter values when cells exist, and shows the running total', () => {
    show(
      <TripsStep
        model={model({
          draft: draft([
            {
              originZoneId: 'z-in',
              destinationZoneId: 'z-west',
              vehicleClass: 'passenger',
              vehiclesPerHour: 100,
            },
          ]),
        })}
        actions={{ changeDraft: vi.fn() }}
        canEdit
      />,
    );
    expect(screen.queryByRole('button', { name: 'Start from typical weekday morning' })).toBeNull();
    expect(screen.getByText('About 300 trips over 3 hours')).toBeTruthy();
  });
  it('says "n of cap allowed" above 80 percent of the cap', () => {
    show(
      <TripsStep
        model={model({
          maxTrips: 300,
          draft: draft([
            {
              originZoneId: 'z-in',
              destinationZoneId: 'z-west',
              vehicleClass: 'passenger',
              vehiclesPerHour: 100,
            },
          ]),
        })}
        actions={{ changeDraft: vi.fn() }}
        canEdit
      />,
    );
    expect(screen.getByText('300 of 300 allowed')).toBeTruthy();
  });
  it('without demand.edit every field is disabled', () => {
    show(
      <TripsStep model={model()} actions={{ changeDraft: vi.fn() }} canEdit={false} />,
      'simtj-player',
    );
    const field = screen.getByLabelText('Cars from Zona Río to Acceso oeste: vehicles per hour');
    expect((field as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Start from typical weekday morning' })).toBeNull();
  });
  it('keeps the synthetic label on the step', () => {
    show(<TripsStep model={model()} actions={{}} canEdit />);
    expect(screen.getByText('Synthetic demand: assumed volumes, not observed.')).toBeTruthy();
  });
});
describe('BuildStep (R7)', () => {
  const ok = {
    kind: 'succeeded',
    demandRevisionId: 'demand-abc123',
    routedTrips: 950,
    unroutableTrips: 12,
  } as const;
  it('shows the review before the build and a disabled button with its reason', () => {
    show(<BuildStep model={model()} actions={{}} canBuild ready />);
    expect(screen.getByText('Places: 3')).toBeTruthy();
    expect(screen.getByText('Traffic is synthetic. It comes from your assumptions.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Build traffic' }).hasAttribute('disabled')).toBe(
      true,
    );
    expect(screen.getByText('This action is not available in this build yet.')).toBeTruthy();
  });
  it('builds when ready and allowed', async () => {
    const build = vi.fn();
    show(<BuildStep model={model()} actions={{ build }} canBuild ready />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Build traffic' }));
    expect(build).toHaveBeenCalledTimes(1);
  });
  it('is blocked with a sentence until the earlier steps are done', () => {
    show(<BuildStep model={model()} actions={{ build: vi.fn() }} canBuild ready={false} />);
    expect(screen.getByText('Finish the earlier steps first.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Build traffic' }).hasAttribute('disabled')).toBe(
      true,
    );
  });
  it('shows progress and offers no second build while in flight', () => {
    show(
      <BuildStep
        model={model({ build: { kind: 'inFlight', status: 'BUILDING' } })}
        actions={{ build: vi.fn() }}
        canBuild
        ready
      />,
    );
    expect(screen.getByRole('status').textContent).toContain('Building traffic');
    expect(screen.getByRole('button', { name: 'Build traffic' }).hasAttribute('disabled')).toBe(
      true,
    );
  });
  it('success: "Traffic ready", routed and unroutable counts, the ID only in Technical details', () => {
    show(
      <BuildStep model={model({ build: ok })} actions={{}} canBuild={false} ready />,
      'simtj-player',
    );
    expect(screen.getByText('Traffic ready')).toBeTruthy();
    expect(screen.getByText('950 trips can be driven, 12 have no possible route')).toBeTruthy();
    expect(screen.getByText(/demand-abc123/).closest('details')).not.toBeNull();
    // read-only for a role without demand.edit: no build button
    expect(screen.queryByRole('button', { name: 'Build traffic' })).toBeNull();
  });
  it('failure is never shown as success, names the step to fix and opens it', async () => {
    const go = vi.fn();
    const error = {
      envelope: {
        code: 'DEMAND_UNROUTABLE_THRESHOLD',
        message: 'x',
        correlationId: '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f',
        retryable: false,
      },
      status: 422,
      source: 'server',
    } as never;
    show(
      <BuildStep
        model={model({ build: { kind: 'failed', error } })}
        actions={{ goToStep: go }}
        canBuild
        ready
      />,
    );
    expect(screen.queryByText('Traffic ready')).toBeNull();
    expect(screen.getByText('Traffic could not be built.')).toBeTruthy();
    expect(
      screen.getByText('Check entrances, exits and truck volumes in Steps 3 and 4'),
    ).toBeTruthy();
    expect(document.body.textContent).toContain('3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f');
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Go to Entrances and exits' }));
    expect(go).toHaveBeenCalledWith('entrances');
  });
  it('a failed status read while building is shown with its reference, not hidden behind "Building"', () => {
    const readError = {
      envelope: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'x',
        correlationId: '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f',
        retryable: true,
      },
      status: 503,
      source: 'server',
    } as never;
    show(
      <BuildStep
        model={model({ build: { kind: 'inFlight', status: 'PENDING', readError } })}
        actions={{}}
        canBuild
        ready
      />,
    );
    expect(screen.getByText(/The build status could not be read\. Trying again\./)).toBeTruthy();
    expect(document.body.textContent).toContain('3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f');
  });
  it('a retryable failure has one working "Try again", the Error_Presenter\'s, wired to the retry', async () => {
    const retryBuild = vi.fn();
    const error = {
      envelope: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'x',
        correlationId: '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f',
        retryable: true,
      },
      status: 503,
      source: 'server',
    } as never;
    show(
      <BuildStep
        model={model({ build: { kind: 'failed', error, retryable: true } })}
        actions={{ retryBuild }}
        canBuild
        ready
      />,
    );
    const buttons = screen.getAllByRole('button', { name: 'Try again' });
    expect(buttons).toHaveLength(1);
    await userEvent.setup().click(buttons[0] as HTMLElement);
    expect(retryBuild).toHaveBeenCalledTimes(1);
  });
  it('replacing an existing traffic setup asks first, in one modal', async () => {
    const build = vi.fn();
    show(<BuildStep model={model()} actions={{ build }} canBuild ready replacesTrafficSetup />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Build traffic' }));
    expect(build).not.toHaveBeenCalled();
    const dialog = document.querySelector('dialog');
    expect(dialog?.hasAttribute('open')).toBe(true);
    expect(dialog?.textContent).toContain('Replace the traffic setup?');
  });
});
describe('CreateScenarioStep (R8)', () => {
  const revs = [
    { demandRevisionId: 'demand-1', builtOn: '2026-10-30', trips: 900, note: 'Morning' },
    { demandRevisionId: 'demand-2', builtOn: '2026-10-31', trips: 1200, note: 'Heavier' },
  ];
  it('lists the reasons in order, as sentences beside the button', () => {
    const m = (over: Partial<SetupModel>) => model({ demandRevisions: revs, ...over });
    show(<CreateScenarioStep model={model()} actions={{}} canCreate />);
    expect(
      screen.getByText('Build traffic for this study area before creating a scenario.'),
    ).toBeTruthy();
    cleanup();
    show(<CreateScenarioStep model={m({ creating: true })} actions={{}} canCreate />);
    expect(screen.getByText('Creating the scenario…')).toBeTruthy();
    cleanup();
    show(<CreateScenarioStep model={m({})} actions={{}} canCreate />);
    expect(screen.getByText('Enter a scenario name.')).toBeTruthy();
    cleanup();
    show(<CreateScenarioStep model={m({ scenarioName: 'Base' })} actions={{}} canCreate />);
    expect(screen.getByText('Choose a traffic setup.')).toBeTruthy();
  });
  it('lets the user choose a traffic setup by plain label, with the ID in Technical details', async () => {
    const choose = vi.fn();
    show(
      <CreateScenarioStep
        model={model({
          demandRevisions: revs,
          scenarioName: 'Base',
          selectedDemandRevisionId: 'demand-1',
        })}
        actions={{ chooseDemandRevision: choose, create: vi.fn() }}
        canCreate
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: /Built 2026-10-31, about 1200 trips/ }));
    expect(choose).toHaveBeenCalledWith('demand-2');
    expect(screen.getByText(/about 900 trips \(SYNTHETIC DEMAND\)/)).toBeTruthy();
    expect(screen.getByText(/demand-1/).closest('details')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Create scenario' }).hasAttribute('disabled')).toBe(
      false,
    );
  });
  it('enabled only when everything is chosen and the create action exists', async () => {
    const create = vi.fn();
    show(
      <CreateScenarioStep
        model={model({
          demandRevisions: [revs[0] as (typeof revs)[number]],
          scenarioName: 'Base',
          selectedDemandRevisionId: 'demand-1',
        })}
        actions={{ create }}
        canCreate
      />,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Create scenario' }));
    expect(create).toHaveBeenCalledTimes(1);
  });
  it('without scenarioVersion.save there is no create control', () => {
    show(<CreateScenarioStep model={model()} actions={{}} canCreate={false} />, 'simtj-player');
    expect(screen.queryByRole('button', { name: 'Create scenario' })).toBeNull();
  });
});
