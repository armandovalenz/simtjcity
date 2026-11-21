// The in-app unsaved-work guard in Area_Mode (review of PR #162, finding 8). Mounted under a data
// router from the test harness, because `useBlocker` needs one; the shell still mounts
// `BrowserRouter` (G-08), so in production only `beforeunload` is active until the shell moves.
// The answers of the Api_Client are scripted values: a fixture test, not a server execution.
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLocation, useNavigate } from 'react-router';
import type { ReactElement } from 'react';
import { ModalGuardProvider } from '../setup/modal-slot';
import { SetupPanel } from '../setup/SetupPanel';
import { AREA_ID, PROJECT_ID } from '../testing/fixtures';
import { captureAnnouncements, okResult, renderEditor } from '../testing/render';
import { useDispatch, useGetState } from './store';
import { UnsavedGuard } from './unsaved-guard';

let restore: () => void = () => undefined;
beforeEach(() => {
  restore = captureAnnouncements().restore;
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

/** Test-only stand-ins: an in-app link to another page, and one trip cell in the OD draft. */
function Leave(): ReactElement {
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const getState = useGetState();
  const where = useLocation().pathname;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          void navigate('/elsewhere');
        }}
      >
        test: leave
      </button>
      <button
        type="button"
        onClick={() => {
          const z = getState().zones;
          const zoneId = z.kind === 'ready' ? (z.draft.zones[0]?.zoneId ?? '') : '';
          dispatch({
            type: 'demandCells',
            odMatrix: [
              {
                originZoneId: zoneId,
                destinationZoneId: zoneId,
                vehicleClass: 'passenger',
                vehiclesPerHour: 10,
              },
            ],
            edited: [],
          });
        }}
      >
        test: add a trip cell
      </button>
      <p data-testid="where">{where}</p>
    </>
  );
}

function show() {
  return renderEditor({
    role: 'simtj-admin',
    query: `areaId=${AREA_ID}`,
    dataRouter: true,
    view: (
      <ModalGuardProvider>
        <SetupPanel mode="area" />
        <UnsavedGuard />
        <Leave />
      </ModalGuardProvider>
    ),
    scene: { override: { 'zoneSets.create': () => okResult(POINTER, 201) } },
  });
}

describe('Area_Mode in-app navigation guard', () => {
  it('leaves without asking while nothing is unsaved', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByRole('button', { name: 'Add your first place' });
    await user.click(screen.getByRole('button', { name: 'test: leave' }));
    await waitFor(() => {
      expect(screen.getByTestId('where').textContent).toBe('/elsewhere');
    });
    expect(screen.queryByRole('alertdialog', { name: 'Unsaved changes' })).toBeNull();
  });

  it('asks before leaving with an unsaved zone draft; Stay keeps the page and the draft', async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Add your first place' }));
    await user.click(screen.getByRole('button', { name: 'test: leave' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Unsaved changes' });
    expect(screen.getByTestId('where').textContent).toBe('/');
    await user.click(screen.getByRole('button', { name: 'Stay' }));
    await waitFor(() => {
      expect(dialog.hasAttribute('open')).toBe(false);
    });
    expect(screen.getByTestId('where').textContent).toBe('/');
    expect(screen.getByRole('heading', { name: 'Place 1' })).toBeTruthy();
  });

  it('asks with a trip draft, which cannot be read back, even after the places are saved', async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Add your first place' }));
    await user.click(screen.getByRole('button', { name: 'Save places' }));
    await waitFor(() => {
      expect(screen.queryByText('You have unsaved changes to your places.')).toBeNull();
    });
    // A trip cell in the session's OD draft (the Trips step writes the same event).
    await user.click(screen.getByRole('button', { name: 'test: add a trip cell' }));
    await user.click(screen.getByRole('button', { name: 'test: leave' }));
    expect(await screen.findByRole('alertdialog', { name: 'Unsaved changes' })).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/');
    // Leave goes on to the other page.
    await user.click(screen.getByRole('button', { name: 'Leave' }));
    await waitFor(() => {
      expect(screen.getByTestId('where').textContent).toBe('/elsewhere');
    });
  });
});
