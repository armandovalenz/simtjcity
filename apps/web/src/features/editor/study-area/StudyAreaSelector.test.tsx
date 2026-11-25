// Task 16.8 (component part): the Study_Area_Selector (Requirements 18.2, 18.5 to 18.8, 18.14 to
// 18.22). A scripted Api_Client stands in for the Area_Service (a labeled fake). Status polls run on
// the real 2-second schedule, so each polling test waits one interval.
import { ROLES, authorize, type Role } from '@simtj/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { studyArea } from '../testing/fixtures';
import {
  captureAnnouncements,
  errorResult,
  okResult,
  renderEditor,
  type RenderOptions,
  type Responder,
} from '../testing/render';

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
});

const FIXTURE = {
  fixtureBoundary: {
    type: 'Polygon',
    coordinates: [
      [
        [-117.025, 32.52],
        [-117.01, 32.52],
        [-117.01, 32.53],
        [-117.025, 32.53],
        [-117.025, 32.52],
      ],
    ],
  },
  maxStudyAreaKm2: 4,
  areaMethod: 'WGS84_ELLIPSOID_GEODESIC',
};

const NEW_AREA = 'area-new00001';
const pending = studyArea({
  areaId: NEW_AREA,
  status: 'PENDING',
  networkRevisionId: undefined,
} as never);

function openSelector(o: RenderOptions & { override?: Record<string, Responder> } = {}) {
  return renderEditor(
    {
      role: 'simtj-admin',
      ...o,
      query: 'view=studyArea',
      scene: { override: { 'fixtureBoundary.get': () => okResult(FIXTURE), ...o.override } },
    },
    capture.spoken,
  );
}

const canPrepare = (role: Role): boolean =>
  authorize({ role, permission: 'studyArea.prepare', isProjectMember: true, isRunCreator: false })
    .allowed;

describe('Feature: 2d-editor Study_Area_Selector (Requirement 18)', () => {
  it.each(ROLES)('%s: the selector exists only with studyArea.prepare (18.2)', async (role) => {
    openSelector({ role });
    if (canPrepare(role)) {
      expect(await screen.findByRole('heading', { name: 'New study area' })).toBeTruthy();
      expect(screen.getByLabelText('West longitude (degrees)')).toBeTruthy();
    } else {
      await screen.findByRole('heading', { name: 'Plan (2D) editor' });
      expect(screen.queryByRole('heading', { name: 'New study area' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Prepare network' })).toBeNull();
      expect(screen.queryByLabelText('West longitude (degrees)')).toBeNull();
    }
  });

  it('shows the corners with 6 decimals, the size, the comparability note, and needs a name (18.5, 18.9, 18.14, 18.15)', async () => {
    openSelector();
    const west = await screen.findByLabelText<HTMLInputElement>('West longitude (degrees)');
    expect(west.value).toMatch(/^-117\.\d{6}$/);
    // Copy changed (scenario-setup-ux R13.11): "{size} km² of {max} km² allowed".
    expect(screen.getByText(/^\d+\.\d{2} km² of 4 km² allowed$/)).toBeTruthy();
    expect(screen.getByText('Box is valid.')).toBeTruthy();
    expect(
      screen.getByText(
        'A different box creates a different network. Runs on different networks are not comparable.',
      ),
    ).toBeTruthy();
    const prepare = screen.getByRole('button', { name: 'Prepare network' });
    expect(prepare.matches(':disabled')).toBe(true);
    expect(
      document.getElementById(prepare.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toContain('Enter a name for the study area.');
  });

  it('a corner outside the Zona Río rectangle draws the box invalid and disables "Prepare network" (18.10)', async () => {
    const user = userEvent.setup();
    openSelector();
    await user.type(await screen.findByLabelText('Study area name'), 'Centro');
    const west = screen.getByLabelText('West longitude (degrees)');
    await user.clear(west);
    await user.type(west, '-117.05{Enter}');
    expect(
      await screen.findAllByText('The box must be inside the Zona Río rectangle.'),
    ).not.toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Prepare network' }).matches(':disabled')).toBe(true);
  });

  it('arrow keys on the box handle move, Shift or Ctrl use the large step, Alt resizes, and the key never reaches the map (18.6 to 18.8, R13.16)', async () => {
    openSelector();
    const handle = await screen.findByRole('group', { name: 'Study area box' });
    const west = screen.getByLabelText<HTMLInputElement>('West longitude (degrees)');
    const east = screen.getByLabelText<HTMLInputElement>('East longitude (degrees)');
    const north = screen.getByLabelText<HTMLInputElement>('North latitude (degrees)');
    const before = Number(west.value);
    const beforeEast = Number(east.value);
    const beforeNorth = Number(north.value);
    handle.focus();
    fireEvent.focus(handle);
    // Copy changed (R13.16): Shift, Ctrl or Cmd is the large step, Alt resizes.
    expect(capture.spoken).toContain(
      'Arrow keys move the box. Shift, Ctrl or Cmd plus arrow keys move it in larger steps. Alt plus arrow keys resize it.',
    );
    const right = new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      bubbles: true,
      cancelable: true,
    });
    handle.dispatchEvent(right);
    expect(right.defaultPrevented).toBe(true);
    await waitFor(() => {
      expect(Number(west.value)).toBeCloseTo(before + 0.0001, 6);
    });
    fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true });
    await waitFor(() => {
      expect(Number(west.value)).toBeCloseTo(before + 0.0001 + 0.001, 6);
    });
    expect(Number(east.value)).toBeCloseTo(beforeEast + 0.0001 + 0.001, 6);
    // Alt resizes the east edge only; Alt + Ctrl is the large resize step.
    fireEvent.keyDown(handle, { key: 'ArrowRight', altKey: true });
    await waitFor(() => {
      expect(Number(east.value)).toBeCloseTo(beforeEast + 0.0011 + 0.0001, 6);
    });
    expect(Number(west.value)).toBeCloseTo(before + 0.0011, 6);
    fireEvent.keyDown(handle, { key: 'ArrowUp', altKey: true, ctrlKey: true });
    await waitFor(() => {
      expect(Number(north.value)).toBeCloseTo(beforeNorth + 0.001, 6);
    });
  });
  it('Enter on the box handle prepares only when the name is filled and the box is valid (R13.16)', async () => {
    const user = userEvent.setup();
    const view = openSelector({ override: { 'areas.create': () => okResult(pending, 202) } });
    const handle = await screen.findByRole('group', { name: 'Study area box' });
    handle.focus();
    await user.keyboard('{Enter}');
    expect(view.api.calls.filter((c) => c.id === 'areas.create')).toHaveLength(0);
    await user.type(screen.getByLabelText('Study area name'), 'Centro');
    handle.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(view.api.calls.filter((c) => c.id === 'areas.create')).toHaveLength(1);
    });
  });
  it('the name comes first, then the Draw area and whole-area choices, then size and validity; the corners are collapsed under "Type exact corners" (R13.12)', async () => {
    openSelector();
    const name = await screen.findByLabelText('Study area name');
    const draw = screen.getByRole('button', { name: 'Draw area' });
    const whole = screen.getByRole('button', { name: 'Use the whole Zona Río area' });
    const size = screen.getByText(/^\d+\.\d{2} km² of 4 km² allowed$/);
    const follows = (a: Node, b: Node): boolean =>
      (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(name, draw)).toBe(true);
    expect(follows(draw, whole)).toBe(true);
    expect(follows(whole, size)).toBe(true);
    const summary = screen.getByText('Type exact corners');
    const details = summary.closest('details');
    expect(details?.open).toBe(false);
    expect(details?.contains(screen.getByLabelText('West longitude (degrees)'))).toBe(true);
    expect(screen.getByRole('meter', { name: 'Study area size' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Prepare network' })).toBeTruthy();
    expect(screen.getByText('Click and drag on the map to draw your study area.')).toBeTruthy();
  });
  it('"Use the whole Zona Río area" sets the full rectangle and says so (R13.7, R13.8, R13.19)', async () => {
    const user = userEvent.setup();
    const view = openSelector();
    await user.type(await screen.findByLabelText('Study area name'), 'Centro');
    await user.click(screen.getByRole('button', { name: 'Use the whole Zona Río area' }));
    expect(screen.getByLabelText<HTMLInputElement>('West longitude (degrees)').value).toBe(
      '-117.025000',
    );
    expect(screen.getByLabelText<HTMLInputElement>('East longitude (degrees)').value).toBe(
      '-117.010000',
    );
    expect(screen.getByLabelText<HTMLInputElement>('South latitude (degrees)').value).toBe(
      '32.520000',
    );
    expect(screen.getByLabelText<HTMLInputElement>('North latitude (degrees)').value).toBe(
      '32.530000',
    );
    expect(screen.getByText(/^Using the whole Zona Río area, \d+\.\d{2} km²\.$/)).toBeTruthy();
    expect(screen.getByText('Box is valid.')).toBeTruthy();
    // The same request body as a typed or drawn box: { name, boundary } and nothing else (R13.19).
    await user.click(screen.getByRole('button', { name: 'Prepare network' }));
    const create = view.api.calls.filter((c) => c.id === 'areas.create');
    expect(Object.keys(create[0]?.body as object).sort()).toEqual(['boundary', 'name']);
  });
  it('a rectangle larger than the cap gives the largest box that fits, with the explanation (R13.9)', async () => {
    const user = userEvent.setup();
    openSelector({
      override: { 'fixtureBoundary.get': () => okResult({ ...FIXTURE, maxStudyAreaKm2: 1 }) },
    });
    await user.click(await screen.findByRole('button', { name: 'Use the whole Zona Río area' }));
    expect(
      screen.getByText(
        'The whole area is larger than 1 km². We selected the largest box that fits. Move or resize it if you want another part.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Box is valid.')).toBeTruthy();
    expect(screen.getByText(/^(0\.9\d|1\.00) km² of 1 km² allowed$/)).toBeTruthy();
  });
  it('Undo box change returns to the box before the last change (R13.6)', async () => {
    const user = userEvent.setup();
    openSelector();
    const west = await screen.findByLabelText<HTMLInputElement>('West longitude (degrees)');
    const initial = west.value;
    const undo = screen.getByRole('button', { name: 'Undo box change' });
    expect(undo.matches(':disabled')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Use the whole Zona Río area' }));
    expect(west.value).toBe('-117.025000');
    await user.click(undo);
    expect(west.value).toBe(initial);
  });
  it('typed corners and the box stay in sync, with the same six-decimal values (R13.13)', async () => {
    const user = userEvent.setup();
    openSelector();
    const west = await screen.findByLabelText<HTMLInputElement>('West longitude (degrees)');
    await user.clear(west);
    await user.type(west, '-117.02{Enter}');
    expect(west.value).toBe('-117.020000');
    const handle = screen.getByRole('group', { name: 'Study area box' });
    expect(handle.getAttribute('aria-describedby')).not.toBeNull();
    expect(
      document.getElementById(handle.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toContain('West -117.020000');
  });
  it('the Pan map tool is a toggle and the right-click, two-finger and scroll hint is shown (R13)', async () => {
    const user = userEvent.setup();
    openSelector();
    const pan = await screen.findByRole('button', { name: 'Pan map' });
    const draw = screen.getByRole('button', { name: 'Draw area' });
    expect(draw.getAttribute('aria-pressed')).toBe('true');
    expect(pan.getAttribute('aria-pressed')).toBe('false');
    await user.click(pan);
    expect(pan.getAttribute('aria-pressed')).toBe('true');
    expect(draw.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText(/right-click and drag, use two fingers, or scroll/)).toBeTruthy();
  });
  it('202 then a poll to READY announces each status and offers "Open study area" (18.16 to 18.18, 18.22)', async () => {
    const user = userEvent.setup();
    const view = openSelector({
      override: {
        'areas.create': () => okResult(pending, 202),
        'areas.get': () => okResult(studyArea({ areaId: NEW_AREA })),
      },
    });
    await user.type(await screen.findByLabelText('Study area name'), '  Centro  ');
    await user.click(screen.getByRole('button', { name: 'Prepare network' }));
    const create = view.api.calls.filter((c) => c.id === 'areas.create');
    expect(create).toHaveLength(1);
    const body = create[0]?.body as {
      name: string;
      boundary: { type: string; coordinates: number[][][] };
    };
    expect(body.name).toBe('Centro');
    expect(body.boundary.type).toBe('Polygon');
    expect(body.boundary.coordinates[0]).toHaveLength(5);
    expect(create[0]?.idempotencyKey).toMatch(/.+/);
    expect(await screen.findByText('Waiting to start')).toBeTruthy();
    expect(
      await screen.findByRole('button', { name: 'Open study area' }, { timeout: 5000 }),
    ).toBeTruthy();
    expect(screen.getByText('Network ready')).toBeTruthy();
    expect(capture.spoken).toEqual(expect.arrayContaining(['Waiting to start', 'Network ready']));
    expect(view.api.calls.filter((c) => c.id === 'areas.get')).toHaveLength(1);
  });

  it('a FAILED study area shows the code, its reasons and keeps the box (18.19)', async () => {
    const user = userEvent.setup();
    openSelector({
      override: {
        'areas.create': () => okResult(pending, 202),
        'areas.get': () =>
          okResult(
            studyArea({
              areaId: NEW_AREA,
              status: 'FAILED',
              networkRevisionId: undefined,
              failure: {
                code: 'PREPARATION_TASK_FAILED',
                reasons: [{ reason: 'TASK_EXIT', ids: [], count: 1 }],
              },
            } as never),
          ),
      },
    });
    await user.type(await screen.findByLabelText('Study area name'), 'Centro');
    await user.click(screen.getByRole('button', { name: 'Prepare network' }));
    expect(
      await screen.findByText('Failure code: PREPARATION_TASK_FAILED', {}, { timeout: 5000 }),
    ).toBeTruthy();
    expect(screen.getByText('TASK_EXIT: 1')).toBeTruthy();
    expect(screen.getByText('Network preparation failed')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('West longitude (degrees)').value).toMatch(
      /^-117/,
    );
    expect(screen.getByRole('button', { name: 'Prepare network' }).matches(':disabled')).toBe(
      false,
    );
  });

  it('a server /boundary error is shown even when the local check passed (18.20)', async () => {
    const user = userEvent.setup();
    openSelector({
      override: {
        'areas.create': () =>
          errorResult('VALIDATION_ERROR', {
            status: 400,
            fieldErrors: [{ path: '/boundary', code: 'AREA_TOO_LARGE', message: 'x' }],
          }),
      },
    });
    await user.type(await screen.findByLabelText('Study area name'), 'Centro');
    expect(screen.getByText('Box is valid.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Prepare network' }));
    expect(
      await screen.findAllByText('The box is larger than 4 km². Make it smaller.'),
    ).not.toHaveLength(0);
    expect(screen.queryByText('Box is valid.')).toBeNull();
    expect(screen.getByText(/Reference:/)).toBeTruthy();
  });

  it('the progress block names each server stage, keeps a screen reader to one announcement per stage, and offers "Open study area" only after READY (progress block)', async () => {
    const user = userEvent.setup();
    let reads = 0;
    openSelector({
      override: {
        'areas.create': () => okResult(pending, 202),
        'areas.get': () => {
          reads += 1;
          return okResult(
            studyArea(
              reads === 1
                ? ({
                    areaId: NEW_AREA,
                    status: 'PREPARING',
                    networkRevisionId: undefined,
                  } as never)
                : { areaId: NEW_AREA },
            ),
          );
        },
      },
    });
    await user.type(await screen.findByLabelText('Study area name'), 'Centro');
    await user.click(screen.getByRole('button', { name: 'Prepare network' }));
    const block = await screen.findByTestId('study-area-progress');
    // PENDING, from the 202 answer.
    expect(within(block).getByRole('status').textContent).toBe('Waiting to start');
    expect(block.getAttribute('data-tone')).toBe('working');
    expect(within(block).queryByRole('button', { name: 'Open study area' })).toBeNull();
    expect(
      within(block)
        .getAllByRole('listitem')
        .map((li) => li.getAttribute('data-state')),
    ).toEqual(['done', 'current', 'pending', 'pending', 'pending']);
    // The same stage as a chip over the map, hidden from assistive technology.
    expect(screen.getByTestId('study-area-chip').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByTestId('study-area-chip').textContent).toContain('Waiting…');
    // PREPARING, then READY.
    await waitFor(
      () => {
        expect(within(block).getByRole('status').textContent).toBe('Preparing the road network');
      },
      { timeout: 5000 },
    );
    expect(block.getAttribute('data-tone')).toBe('working');
    expect(within(block).queryByRole('button', { name: 'Open study area' })).toBeNull();
    const open = await within(block).findByRole(
      'button',
      { name: 'Open study area' },
      { timeout: 5000 },
    );
    expect(block.getAttribute('data-tone')).toBe('success');
    expect(within(block).getByRole('status').textContent).toBe('Network ready');
    expect(document.activeElement).toBe(open);
    // Each stage was spoken exactly once.
    for (const stage of ['Waiting to start', 'Preparing the road network', 'Network ready']) {
      expect(capture.spoken.filter((s) => s === stage)).toHaveLength(1);
    }
  }, 20_000);

  it('a FAILED study area shows the failure, its reasons and the try-again path inside the progress block', async () => {
    const user = userEvent.setup();
    openSelector({
      override: {
        'areas.create': () => okResult(pending, 202),
        'areas.get': () =>
          okResult(
            studyArea({
              areaId: NEW_AREA,
              status: 'FAILED',
              networkRevisionId: undefined,
              failure: {
                code: 'PREPARATION_TASK_FAILED',
                reasons: [{ reason: 'TASK_EXIT', ids: [], count: 1 }],
              },
            } as never),
          ),
      },
    });
    await user.type(await screen.findByLabelText('Study area name'), 'Centro');
    await user.click(screen.getByRole('button', { name: 'Prepare network' }));
    const block = await screen.findByTestId('study-area-progress');
    await waitFor(
      () => {
        expect(block.getAttribute('data-tone')).toBe('failed');
      },
      { timeout: 5000 },
    );
    expect(within(block).getByRole('status').textContent).toBe('Network preparation failed');
    expect(within(block).getByText('Failure code: PREPARATION_TASK_FAILED')).toBeTruthy();
    expect(within(block).getByText('TASK_EXIT: 1')).toBeTruthy();
    expect(
      within(block).getByText(/You can change the box or the name and try again/),
    ).toBeTruthy();
    expect(within(block).queryByRole('button', { name: 'Open study area' })).toBeNull();
    // The way to try again is the same button, enabled and right below the block.
    expect(screen.getByRole('button', { name: 'Prepare network' }).matches(':disabled')).toBe(
      false,
    );
    expect(screen.getByTestId('study-area-actions').contains(block)).toBe(true);
  }, 20_000);
});
