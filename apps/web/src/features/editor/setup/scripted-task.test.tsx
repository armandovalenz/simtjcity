// Evidence tests (scenario-setup-ux R12.1, R12.2). They RECORD numbers through test annotations and
// never fail on a value. What is counted is only what the build can do today:
//  - the scripted task covers the part of "blank study area to created scenario" that exists
//    (Step 1: choose the whole area, name it, prepare it, open it). Steps 2 to 6 are stubbed in this
//    build (no zones or demand slices, no scenarios.create contract), so the full path cannot be
//    scripted and is NOT claimed.
//  - the panel count is taken in Area mode on the committed test network.
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { studyArea } from '../testing/fixtures';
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
      `MEASURED Step 1 only: ${String(clicks)} clicks and ${String(keystrokes)} keystrokes from a blank ` +
        'study area to an opened, prepared area (drawing by pointer would replace the first click with a drag). ' +
        'Steps 2 to 6 are stubbed in this build, so no count for the whole path exists. ' +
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
