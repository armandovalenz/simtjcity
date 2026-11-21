// Evidence tests (scenario-setup-ux R12.1, R12.2). They RECORD numbers through test annotations and
// never fail on a value. What is counted:
//  - Step 1 (blank study area to an opened, prepared area), pointer path;
//  - Steps 2 to 5 (opened blank study area to "Traffic ready"), pointer path, with scripted server
//    answers. The map click that selects a road is stood in for by one button click, counted as one
//    click. Creating the scenario (Step 6) is blocked in this build, so the path to a created
//    scenario is NOT claimed;
//  - the panel count is taken in Area mode on the committed test network.
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useDispatch } from '../session/store';
import { AREA_ID, CORRELATION, PROJECT_ID, studyArea } from '../testing/fixtures';
import { captureAnnouncements, okResult, renderEditor } from '../testing/render';
import { ZONA_RIO_BOUNDARY_COPY } from '../study-area/zona-rio-boundary';
let restore: () => void = () => undefined;
beforeEach(() => {
  restore = captureAnnouncements().restore;
});
afterEach(() => {
  cleanup();
  restore();
});
const BOUNDARY = {
  fixtureBoundary: ZONA_RIO_BOUNDARY_COPY,
  maxStudyAreaKm2: 4,
  areaMethod: 'WGS84_ELLIPSOID_GEODESIC',
};
describe('usage evidence (recorded, not asserted)', () => {
  it('Step 1 scripted task: clicks and keystrokes from a blank area to an opened, prepared area', async ({
    annotate,
  }) => {
    let status: 'PENDING' | 'READY' = 'PENDING';
    renderEditor({
      role: 'simtj-admin',
      query: 'view=studyArea',
      scene: {
        override: {
          'fixtureBoundary.get': () => okResult(BOUNDARY),
          'areas.create': () => okResult(studyArea({ status: 'READY' }), 202),
          'areas.get': () => okResult(studyArea({ status })),
        },
      },
    });
    status = 'READY';
    const user = userEvent.setup();
    let clicks = 0;
    let keystrokes = 0;
    await user.click(await screen.findByRole('button', { name: 'Use the whole Zona Río area' }));
    clicks += 1;
    const name = 'Centro';
    await user.type(screen.getByLabelText('Study area name'), name);
    clicks += 1; // typing focuses the field with one click
    keystrokes += name.length;
    await user.click(screen.getByRole('button', { name: 'Prepare area' }));
    clicks += 1;
    await user.click(await screen.findByRole('button', { name: 'Open study area' }));
    clicks += 1;
    await annotate(
      `MEASURED Step 1: ${String(clicks)} clicks and ${String(keystrokes)} keystrokes from a blank ` +
        'study area to an opened, prepared area (drawing by pointer would replace the first click with a drag). ' +
        'No reference count from the old flow was recorded: the old flow is not on this branch.',
    );
    expect(clicks).toBeGreaterThan(0);
  });
  it('panels visible at once in Area mode', async ({ annotate }) => {
    renderEditor({ role: 'simtj-admin', query: 'areaId=area-test0001' });
    await waitFor(() => {
      expect(document.querySelectorAll('[id^="ed-setup-body-"]').length).toBeGreaterThan(0);
    });
    const bodies = document.querySelectorAll('[id^="ed-setup-body-"]').length;
    const openDetails = document.querySelectorAll('details[open]').length;
    const allDetails = document.querySelectorAll('details').length;
    await annotate(
      `MEASURED Area mode, committed test network, after this change: ${String(bodies)} setup step body open, ` +
        `${String(openDetails)} of ${String(allDetails)} disclosures open (Details region collapsed). ` +
        'The same count before the change was not taken: the old layout is not on this branch.',
    );
    expect(bodies).toBe(1);
  });
});

function SelectRoad() {
  const dispatch = useDispatch();
  return (
    <button
      type="button"
      onClick={() => {
        dispatch({ type: 'select', selection: { kind: 'edge', id: 'L' } });
      }}
    >
      test: select road
    </button>
  );
}

describe('usage evidence, steps 2 to 5 (recorded, not asserted)', () => {
  it('clicks and keystrokes from an opened blank study area to "Traffic ready", pointer path', async ({
    annotate,
  }) => {
    renderEditor({
      role: 'simtj-admin',
      query: `areaId=${AREA_ID}`,
      mapChildren: <SelectRoad />,
      scene: {
        override: {
          'zoneSets.create': () =>
            okResult(
              {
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
              },
              201,
            ),
          'demandBuilds.create': () =>
            okResult(
              {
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
              },
              202,
            ),
          'demandRevisions.get': () =>
            okResult({
              demandRevisionId: 'demand-0001',
              networkRevisionId: 'net-unit-0001',
              zoneSetRevisionId: 'zones-0001',
              synthetic: true,
              dataLabel: 'SYNTHETIC DEMAND',
              createdAt: '2026-10-30T20:01:00Z',
            }),
        },
      },
    });
    const user = userEvent.setup();
    let clicks = 0;
    const click = async (el: HTMLElement): Promise<void> => {
      clicks += 1;
      await user.click(el);
    };
    await click(await screen.findByRole('button', { name: 'Add your first place' }));
    await click(
      await screen.findByRole('button', {
        name: 'Add a place at the center, then edit its corners',
      }),
    );
    await click(screen.getByRole('button', { name: 'test: select road' }));
    const link = await screen.findByRole<HTMLButtonElement>('button', {
      name: 'Use the selected road for Place 2',
    });
    await waitFor(() => {
      expect(link.disabled).toBe(false);
    });
    await click(link);
    await click(screen.getByRole('button', { name: 'Save places' }));
    await click(await screen.findByRole('button', { name: 'Continue to Entrances and exits' }));
    await click(await screen.findByRole('radio', { name: 'Both' }));
    await click(await screen.findByRole('button', { name: 'Continue to Trips' }));
    await click(await screen.findByRole('button', { name: 'Start from typical weekday morning' }));
    await click(await screen.findByRole('button', { name: 'Continue to Build traffic' }));
    await click(await screen.findByRole('button', { name: 'Build traffic' }));
    expect((await screen.findAllByText('Traffic ready')).length).toBeGreaterThan(0);
    await annotate(
      `MEASURED pointer path, Steps 2 to 5: ${String(clicks)} clicks and 0 keystrokes from an opened blank ` +
        'study area (READY, no places) to "Traffic ready". Two places, one road, one entrance choice, starter ' +
        'values, no edited volume. The road selection is one click on a stand-in button, where the real ' +
        'flow clicks the map. Scripted server answers, jsdom, small test network. No count from the old flow ' +
        'exists on this branch.',
    );
    expect(clicks).toBeGreaterThan(0);
  }, 30_000);
});
