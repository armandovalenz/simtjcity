// Cross-cutting checks of the Setup_Flow (scenario-setup-ux tasks 4.3, 9.2, 9.3): per-role controls
// of every new step against the Permission_Matrix, sanitized logging, and the truthfulness labels.
import { ROLES, authorize, type Role } from '@simtj/contracts';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiResult } from '../../../shared/api/types';
import { SHIPPED_CATALOGS } from '../../../shared/i18n/i18n';
import { CONTROL_PERMISSION_MAP } from '../session/control-permissions';
import { studyArea } from '../testing/fixtures';
import { captureAnnouncements, errorResult, okResult, renderEditor } from '../testing/render';
import { ZONA_RIO_BOUNDARY_COPY } from '../study-area/zona-rio-boundary';
import { UNAVAILABLE_MODEL, type SetupModel } from './model/setup-model';
import type { PlaceVM } from './model/types';
import { AreaStep } from './steps/AreaStep';
import { BuildStep } from './steps/BuildStep';
import { CreateScenarioStep } from './steps/CreateScenarioStep';
import { EntrancesStep } from './steps/EntrancesStep';
import { PlacesStep } from './steps/PlacesStep';
import { TripsStep } from './steps/TripsStep';
let restore: () => void = () => undefined;
beforeEach(() => {
  restore = captureAnnouncements().restore;
});
afterEach(() => {
  cleanup();
  restore();
});
const allowed = (role: Role, control: keyof typeof CONTROL_PERMISSION_MAP): boolean =>
  authorize({
    role,
    permission: CONTROL_PERMISSION_MAP[control],
    isProjectMember: true,
    isRunCreator: false,
  }).allowed;
const outside: PlaceVM = {
  zoneId: 'z1',
  name: 'Acceso oeste',
  kind: 'SURROUNDING',
  gateways: [{ edgeId: 'e1', zoneId: 'z1', roadName: 'Calle Segunda', direction: 'SOURCE' }],
};
const inside: PlaceVM = { zoneId: 'z0', name: 'Zona Río', kind: 'INTERNAL', gateways: [] };
const model: SetupModel = {
  ...UNAVAILABLE_MODEL,
  available: true,
  places: [inside, outside],
  hours: 3,
  maxTrips: 1000,
};
const BOUNDARY = {
  fixtureBoundary: ZONA_RIO_BOUNDARY_COPY,
  maxStudyAreaKm2: 4,
  areaMethod: 'WGS84_ELLIPSOID_GEODESIC',
};
function show(role: Role, view: ReactNode) {
  return renderEditor({
    role,
    view,
    query: 'view=studyArea',
    scene: { override: { 'fixtureBoundary.get': () => okResult(BOUNDARY) } },
  });
}
describe.each(ROLES)('Control_Permission_Map of the Setup_Flow: %s (R3.8, R11.5)', (role) => {
  it('Area step: the tool, name, whole-area and Prepare controls exist exactly with studyArea.prepare', () => {
    show(role, <AreaStep />);
    const can = allowed(role, 'studyArea.prepare');
    for (const c of ['studyArea.draw', 'studyArea.corners', 'studyArea.name'] as const) {
      expect(allowed(role, c)).toBe(can);
    }
    expect(screen.queryByLabelText('Study area name') !== null).toBe(can);
    expect(screen.queryByRole('button', { name: 'Use the whole Zona Río area' }) !== null).toBe(
      can,
    );
    expect(screen.queryByRole('button', { name: 'Draw area on the map' }) !== null).toBe(can);
    expect(screen.queryByRole('button', { name: 'Prepare area' }) !== null).toBe(can);
    expect(screen.queryByText('Type exact corners') !== null).toBe(can);
  });
  it('Places step: the add control exists exactly with zones.manage', () => {
    show(
      role,
      <PlacesStep
        model={{ ...model, places: [] }}
        actions={{}}
        canManage={allowed(role, 'zones.draw')}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Add your first place' }) !== null).toBe(
      allowed(role, 'zones.draw'),
    );
  });
  it('Entrances step: the three-way choice is a radio group exactly with demand.edit', () => {
    show(
      role,
      <EntrancesStep model={model} actions={{}} canEdit={allowed(role, 'trafficInput.source')} />,
    );
    expect(screen.queryAllByRole('radio').length > 0).toBe(allowed(role, 'trafficInput.source'));
  });
  it('Trips step: starter values and enabled fields exist exactly with demand.edit', () => {
    show(
      role,
      <TripsStep
        model={model}
        actions={{ changeDraft: () => undefined }}
        canEdit={allowed(role, 'od.cells')}
      />,
    );
    const can = allowed(role, 'od.cells');
    expect(
      screen.queryByRole('button', { name: 'Start from typical weekday morning' }) !== null,
    ).toBe(can);
    const field = screen.getByLabelText<HTMLInputElement>(
      'Cars from Zona Río to Acceso oeste: vehicles per hour',
    );
    expect(field.disabled).toBe(!can);
  });
  it('Build step: the build button exists exactly with demand.edit', () => {
    show(
      role,
      <BuildStep
        model={model}
        actions={{ build: () => undefined }}
        canBuild={allowed(role, 'demand.build')}
        ready
      />,
    );
    expect(screen.queryByRole('button', { name: 'Build traffic' }) !== null).toBe(
      allowed(role, 'demand.build'),
    );
  });
  it('Create step: the create button exists exactly with scenarioVersion.save', () => {
    show(
      role,
      <CreateScenarioStep
        model={model}
        actions={{}}
        canCreate={allowed(role, 'createScenario.submit')}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Create scenario' }) !== null).toBe(
      allowed(role, 'createScenario.submit'),
    );
  });
});
describe('logging (R11.6)', () => {
  it('logs step events with ids, codes and durations only: no area name, street name, volume or URL', async () => {
    const user = userEvent.setup();
    const view = renderEditor({
      role: 'simtj-admin',
      query: 'view=studyArea',
      scene: {
        override: {
          'fixtureBoundary.get': () => okResult(BOUNDARY),
          'areas.create': () =>
            errorResult('SERVICE_UNAVAILABLE', { status: 503, retryable: true }),
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Use the whole Zona Río area' }));
    await user.type(screen.getByLabelText('Study area name'), 'Colonia Secreta Norte');
    await user.click(screen.getByRole('button', { name: 'Prepare area' }));
    await screen.findAllByRole('alert');
    expect(view.logger.entries.length).toBeGreaterThan(0);
    const text = JSON.stringify(view.logger.entries);
    expect(text).not.toContain('Colonia Secreta Norte');
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toContain('Calle');
    expect(view.logger.entries.some((e) => e.event === 'editor.studyArea.prepare.failed')).toBe(
      true,
    );
    // Only the closed key set of the editor log reaches the logger.
    const allowedKeys = new Set([
      'level',
      'event',
      'projectId',
      'areaId',
      'scenarioId',
      'scenarioVersionId',
      'correlationId',
      'operationCount',
      'issueCodes',
      'durationMs',
      'failureCategory',
      'demandBuildId',
      'zoneSetRevisionId',
      'demandRevisionId',
      'odCellCount',
    ]);
    for (const e of view.logger.entries) {
      for (const k of Object.keys(e)) expect(allowedKeys.has(k), `${e.event}: ${k}`).toBe(true);
    }
  });
});
describe('truthfulness labels (R2.8, R7.6, R9.9)', () => {
  it('the approved labels are unchanged in both locales', () => {
    expect(SHIPPED_CATALOGS['en-US'].labels).toMatchObject({
      syntheticDemand: 'SYNTHETIC DEMAND',
      simulated: 'SIMULATED',
      live: 'LIVE',
      replay: 'REPLAY',
    });
    expect(SHIPPED_CATALOGS['es-MX'].labels).toMatchObject({
      syntheticDemand: 'DEMANDA SINTÉTICA',
      simulated: 'SIMULADO',
      live: 'EN VIVO',
      replay: 'REPETICIÓN',
    });
  });
  it('a failed build never reads as success, and a partial one shows its unroutable count', () => {
    const error = {
      envelope: {
        code: 'DEMAND_UNROUTABLE_THRESHOLD',
        message: 'x',
        correlationId: 'c',
        retryable: false,
      },
      status: 422,
      source: 'server',
    } as never;
    show(
      'simtj-admin',
      <BuildStep
        model={{ ...model, build: { kind: 'failed', error } }}
        actions={{}}
        canBuild
        ready
      />,
    );
    expect(screen.queryByText('Traffic ready')).toBeNull();
    cleanup();
    show(
      'simtj-admin',
      <BuildStep
        model={{
          ...model,
          build: {
            kind: 'succeeded',
            demandRevisionId: 'demand-x',
            routedTrips: 10,
            unroutableTrips: 90,
          },
        }}
        actions={{}}
        canBuild
        ready
      />,
    );
    // 90 of 100 trips have no route: the result states it next to the success line.
    expect(screen.getByText('10 trips can be driven, 90 have no possible route')).toBeTruthy();
  });
  it('the Trips step says its volumes are assumptions, not measured traffic', () => {
    show('simtj-admin', <TripsStep model={model} actions={{}} canEdit />);
    expect(screen.getByText(/These numbers are your assumptions/)).toBeTruthy();
    expect(screen.getByText('Synthetic demand: assumed volumes, not observed.')).toBeTruthy();
  });
  it('the existing Area_Mode study area (READY) shows its status without drawing tools', () => {
    renderEditor({
      role: 'simtj-admin',
      query: 'areaId=area-test0001',
      view: <AreaStep />,
      scene: { override: { 'areas.get': () => okResult(studyArea({ status: 'READY' })) } },
    });
    expect(screen.queryByRole('button', { name: 'Draw area on the map' })).toBeNull();
  });
});
describe('Area step after an ended attempt (review of PR #162, findings 1 and 3)', () => {
  const areaScene = (override: Record<string, () => ApiResult<unknown>>) =>
    renderEditor({
      role: 'simtj-admin',
      query: 'view=studyArea',
      scene: {
        override: {
          'fixtureBoundary.get': () => okResult(BOUNDARY),
          ...override,
        },
      },
    });
  const prepare = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
    await user.click(await screen.findByRole('button', { name: 'Use the whole Zona Río area' }));
    await user.type(screen.getByLabelText('Study area name'), 'Centro');
    await user.click(screen.getByRole('button', { name: 'Prepare area' }));
  };
  it('FAILED unlocks the name and the box, and Prepare area sends a new attempt with a new key', async () => {
    const user = userEvent.setup();
    const view = areaScene({
      'areas.create': () =>
        okResult(
          studyArea({
            status: 'FAILED',
            failure: { code: 'NETWORK_TOO_LARGE', correlationId: 'c', reasons: [] },
          } as never),
          202,
        ),
    });
    await prepare(user);
    expect(await screen.findByText(/choose Prepare area to try again/)).toBeTruthy();
    const name = screen.getByLabelText<HTMLInputElement>('Study area name');
    expect(name.disabled).toBe(false);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Use the whole Zona Río area' })
        .disabled,
    ).toBe(false);
    await user.type(name, ' 2');
    await user.click(screen.getByRole('button', { name: 'Prepare area' }));
    await waitFor(() => {
      expect(view.api.calls.filter((c) => c.id === 'areas.create')).toHaveLength(2);
    });
    const [first, second] = view.api.calls.filter((c) => c.id === 'areas.create');
    expect(second?.idempotencyKey).not.toBe(first?.idempotencyKey);
    expect((second?.body as { name: string }).name).toBe('Centro 2');
  });
  it('a 404 status read stops the poll and shows the error with its reference; editing unlocks', async () => {
    const user = userEvent.setup();
    const view = areaScene({
      'areas.create': () => okResult(studyArea({ status: 'PREPARING' }), 202),
      'areas.get': () => errorResult('NOT_FOUND', { status: 404 }),
    });
    await prepare(user);
    // The first status read is 2 s after the accepted request (real timer of the runner).
    expect(
      await screen.findByText(/The preparation status could not be read/, {}, { timeout: 5000 }),
    ).toBeTruthy();
    expect(screen.getAllByText(/3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f/).length).toBeGreaterThan(0);
    expect(screen.getByLabelText<HTMLInputElement>('Study area name').disabled).toBe(false);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Prepare area' }).disabled).toBe(
      false,
    );
    // NOT_FOUND is not retryable: one read, no "Try again".
    expect(view.api.calls.filter((c) => c.id === 'areas.get')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  }, 15_000);
});
