// Task 16.8 (component part): the Study_Area_Selector (Requirements 18.2, 18.5 to 18.8, 18.14 to
// 18.22). A scripted Api_Client stands in for the Area_Service (a labeled fake). Status polls run on
// the real 2-second schedule, so each polling test waits one interval.
import { ROLES, authorize, type Role } from '@simtj/contracts';
import { fireEvent, screen, waitFor } from '@testing-library/react';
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
    expect(screen.getByText(/^Size: \d+\.\d{2} km² of 4 km² maximum$/)).toBeTruthy();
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

  it('arrow keys on the box handle nudge, Shift resizes, and the key never reaches the map (18.6 to 18.8)', async () => {
    openSelector();
    const handle = await screen.findByRole('group', { name: 'Study area box' });
    const west = screen.getByLabelText<HTMLInputElement>('West longitude (degrees)');
    const east = screen.getByLabelText<HTMLInputElement>('East longitude (degrees)');
    const before = Number(west.value);
    const beforeEast = Number(east.value);
    handle.focus();
    fireEvent.focus(handle);
    expect(capture.spoken).toContain(
      'Arrow keys move the box. Shift plus arrow keys resize it. Hold Ctrl or Cmd for larger steps.',
    );
    const right = new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      bubbles: true,
      cancelable: true,
    });
    handle.dispatchEvent(right);
    expect(right.defaultPrevented).toBe(true);
    await waitFor(() => {
      expect(Number(west.value)).toBeCloseTo(before + 0.0001, 7);
    });
    fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true, ctrlKey: true });
    await waitFor(() => {
      expect(Number(east.value)).toBeCloseTo(beforeEast + 0.0001 + 0.001, 7);
    });
    expect(Number(west.value)).toBeCloseTo(before + 0.0001, 7);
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
});
