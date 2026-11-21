// Search-param navigation without a reload (live bug, dev es-MX): the editor session follows
// `view`, `areaId`, `scenarioId` and `versionId` through the data router. Rendered with the real
// route component under `createMemoryRouter`; the Api_Client and fetch are labeled fakes.
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clickToEvent, hitToleranceMeters } from './map/interactions';
import { versionIdsUpTo } from './panels/ModeIndicator';
import { demandStatusKey } from './home/PickerHome';
import {
  AREA_ID,
  DEMAND_ID,
  FEATURE_INDEX_STUB,
  SCENARIO_ID,
  scenario,
  scenarioVersion,
  studyArea,
} from './testing/fixtures';
import { captureAnnouncements, okResult, renderEditor } from './testing/render';
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
});
describe('picker home', () => {
  it('lists study areas and scenarios with Open links and the primary actions (es-MX)', async () => {
    const view = renderEditor({ dataRouter: true, query: '', locale: 'es-MX' }, capture.spoken);
    expect(await screen.findByRole('heading', { name: 'Áreas de estudio' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Nueva área de estudio' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Crear un escenario en Zona Río/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Abrir el escenario Base' })).toBeTruthy();
    expect(screen.getByText(/Demanda por defecto \(sintética\): no construida/)).toBeTruthy();
    expect(view.api.calls.map((c) => c.id)).toEqual(
      expect.arrayContaining(['areas.list', 'scenarios.list']),
    );
  });
  it('shows guiding empty states', async () => {
    renderEditor({
      dataRouter: true,
      query: '',
      scene: {
        override: {
          'areas.list': () => okResult({ items: [], nextCursor: null }),
          'scenarios.list': () => okResult({ items: [], nextCursor: null }),
        },
      },
    });
    expect(await screen.findByText(/no study areas yet/)).toBeTruthy();
    expect(screen.getByText(/need a study area whose network is ready/)).toBeTruthy();
  });
  it('shows a retry hint for a failed area and no Open for a preparing one', async () => {
    renderEditor({
      dataRouter: true,
      query: '',
      scene: {
        override: {
          'areas.list': () =>
            okResult({
              items: [
                studyArea({
                  areaId: 'area-failed01',
                  name: 'Falló',
                  status: 'FAILED',
                  failure: { code: 'TOPOLOGY_INVALID', retryable: true } as never,
                }),
                studyArea({ areaId: 'area-prep0001', name: 'En curso', status: 'PREPARING' }),
              ],
              nextCursor: null,
            }),
        },
      },
    });
    expect(
      await screen.findByText('Preparation failed. Prepare the study area again.'),
    ).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Open study area En curso/ })).toBeNull();
  });
});
describe('navigation without reload', () => {
  it('the "Prepare a new study area" link opens the selector in place', async () => {
    const user = userEvent.setup();
    const view = renderEditor({ dataRouter: true, query: '' }, capture.spoken);
    await user.click(await screen.findByRole('link', { name: 'New study area' }));
    expect(view.router?.state.location.search).toBe('?view=studyArea');
    expect(await screen.findByRole('heading', { name: 'New study area' })).toBeTruthy();
    expect(screen.queryByTestId('picker-home')).toBeNull();
  });
  it('Open on a scenario loads it, and a search-param push to another version reloads the session', async () => {
    const user = userEvent.setup();
    const view = renderEditor(
      { dataRouter: true, query: '', scene: { head: 'v000002' } },
      capture.spoken,
    );
    await user.click(await screen.findByRole('link', { name: 'Open scenario Base' }));
    await waitFor(() => {
      expect(
        view.api.calls.some(
          (c) => c.id === 'versions.get' && c.params?.['versionId'] === 'v000002',
        ),
      ).toBe(true);
    });
    const mode = await screen.findByTestId('mode-indicator');
    expect(within(mode).getByText(/Base, version v000002/)).toBeTruthy();
    await user.click(within(mode).getByRole('link', { name: 'v000001' }));
    await waitFor(() => {
      expect(
        view.api.calls.some(
          (c) => c.id === 'versions.get' && c.params?.['versionId'] === 'v000001',
        ),
      ).toBe(true);
    });
    expect(
      within(await screen.findByTestId('mode-indicator')).getByText(/version v000001/),
    ).toBeTruthy();
  });
  it('a pushed areaId opens Area_Mode without a reload', async () => {
    const view = renderEditor({ dataRouter: true, query: '' }, capture.spoken);
    await screen.findByTestId('picker-home');
    await act(async () => {
      await view.router?.navigate(`/?areaId=${AREA_ID}`);
    });
    expect(await screen.findByRole('button', { name: 'Options' })).toBeTruthy();
    expect(within(screen.getByTestId('mode-indicator')).getByText('Study area mode')).toBeTruthy();
  });
  it('creating a scenario (201) opens it in place', async () => {
    const user = userEvent.setup();
    const view = renderEditor({
      dataRouter: true,
      query: `areaId=${AREA_ID}`,
      scene: {
        override: {
          'demandRevisions.list': () =>
            okResult({
              items: [
                {
                  demandRevisionId: DEMAND_ID,
                  networkRevisionId: 'net-unit-0001',
                  zoneSetRevisionId: 'zones-test0001',
                  synthetic: true,
                  dataLabel: 'SYNTHETIC_DEMAND',
                  createdAt: '2026-10-30T20:00:00Z',
                },
              ],
              nextCursor: null,
            }),
          'scenarios.create': () =>
            okResult({ scenario: scenario('v000001'), version: scenarioVersion('v000001') }, 201),
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Options' }));
    const dialog = await screen.findByRole('dialog');
    await user.clear(within(dialog).getByLabelText('Scenario name'));
    await user.type(within(dialog).getByLabelText('Scenario name'), 'Centro');
    await user.click(
      await within(dialog).findByRole('radio', { name: `${DEMAND_ID} (synthetic)` }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => {
      expect(view.router?.state.location.search).toBe(
        `?scenarioId=${SCENARIO_ID}&versionId=v000001`,
      );
    });
    expect(await screen.findByTestId('mode-indicator')).toBeTruthy();
    await waitFor(() => {
      expect(
        within(screen.getByTestId('mode-indicator')).getByText(/version v000001/),
      ).toBeTruthy();
    });
  });
});
describe('pure helpers', () => {
  it('versionIdsUpTo lists v000001..head', () => {
    expect(versionIdsUpTo('v000003')).toEqual(['v000001', 'v000002', 'v000003']);
    expect(versionIdsUpTo('nope')).toEqual([]);
  });
  it('demandStatusKey maps absent and known statuses', () => {
    expect(demandStatusKey({})).toBe('editor.home.demand.none');
    expect(demandStatusKey({ defaultDemand: { status: 'BUILDING' } as never })).toBe(
      'editor.home.demand.BUILDING',
    );
  });
  it('hit tolerance is clamped between 5 and 15 m', () => {
    expect(hitToleranceMeters(21, 32.5)).toBe(5);
    expect(hitToleranceMeters(8, 32.5)).toBe(15);
  });
});
describe('map selection', () => {
  const M = 1 / 111_320;
  const index = {
    ...FEATURE_INDEX_STUB,
    edges: [
      {
        edgeId: 'E1',
        allowsVehicles: true,
        bbox: [-117.0, 32.5, -116.999, 32.5] as [number, number, number, number],
        coordinates: [
          [-117.0, 32.5],
          [-116.999, 32.5],
        ],
      },
    ],
    bboxWgs84: [-117.001, 32.499, -116.998, 32.501] as [number, number, number, number],
    junctions: [{ junctionId: 'J1', position: [-116.9995, 32.5 + 6 * M] }],
  } as typeof FEATURE_INDEX_STUB;
  const revision = index.networkRevisionId;
  it('prefers the edge next to a junction over the junction (not inside it)', () => {
    const event = clickToEvent(index, revision, { lng: -116.9995, lat: 32.5 + 1 * M });
    expect(event).toEqual({ type: 'select', selection: { kind: 'edge', id: 'E1' } });
  });
  it('selects the junction when the click is inside it', () => {
    const event = clickToEvent(index, revision, { lng: -116.9995, lat: 32.5 + 6 * M });
    expect(event).toEqual({ type: 'select', selection: { kind: 'junction', id: 'J1' } });
  });
  it('a click far from everything clears the selection', () => {
    expect(clickToEvent(index, revision, { lng: -117.0005, lat: 32.4995 })).toEqual({
      type: 'selectionCleared',
      announce: 'noFeature',
    });
  });
  it('another network revision is rejected', () => {
    expect(clickToEvent(index, 'net-other001', { lng: -116.9995, lat: 32.5 })).toEqual({
      type: 'networkMismatchOnClick',
    });
  });
});
