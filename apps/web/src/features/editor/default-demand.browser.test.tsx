// Browser suite, task 23.6 (Requirement 27): the Default_Demand_Panel and the first scenario of a
// fresh READY study area on a real page. Keyboard only: the default demand revision is already
// selected, so a name and "Create" are enough. Real: MapLibre (WebGL2 through SwiftShader), native
// <dialog>, axe-core with color-contrast. Scripted: the Api_Client and the artifact fetch (labeled
// fakes in testing/render.tsx). The integration-owner request for the full-stack keyboard test
// (27.18, G-09) is separate; this is not an end-to-end run.
import axe from 'axe-core';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../../shared/theme/theme.css';
import { useMap } from '../../shared';
import { AUX_SRC } from './map/layer-ids';
import {
  AREA_ID,
  DEFAULT_DEMAND_ID,
  defaultDemandStatus,
  defaultPointerView,
  demandPointerView,
  scenario,
  scenarioVersion,
  studyArea,
} from './testing/fixtures';
import { captureAnnouncements, okResult, renderEditor } from './testing/render';
const STYLE = {
  version: 8,
  sources: {
    'basemap-points': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
  },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#eef1f4' } },
    { id: 'basemap-labels', type: 'symbol', source: 'basemap-points', layout: {} },
  ],
};
const STYLE_URL = `data:application/json,${encodeURIComponent(JSON.stringify(STYLE))}`;
interface ZoneSource {
  _data?: { geojson?: { features?: Array<{ id?: string | number }> } };
}
const zoneIds = (): Array<string | number | undefined> =>
  (probed?.getSource(AUX_SRC.zones)?._data?.geojson?.features ?? []).map((f) => f.id);
interface MapLike {
  getSource(id: string): ZoneSource | undefined;
}
let probed: MapLike | null = null;
function MapProbe(): ReactElement | null {
  const { map, status } = useMap();
  useEffect(() => {
    probed = status === 'ready' ? (map as unknown as MapLike) : null;
  }, [map, status]);
  return null;
}
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  probed = null;
  capture = captureAnnouncements({ stubCanvas: false, syncFrames: false });
});
afterEach(() => {
  cleanup();
  capture.restore();
});
const REVISIONS = {
  items: [demandPointerView('demand-aaa00001'), defaultPointerView()],
  nextCursor: null,
};
async function openReadyArea(): Promise<ReturnType<typeof renderEditor>> {
  const view = renderEditor(
    {
      config: { tileStyleUrl: STYLE_URL },
      polyfillDialog: false,
      mapChildren: <MapProbe />,
      query: `areaId=${AREA_ID}`,
      scene: {
        override: {
          'areas.get': () => okResult(studyArea({ defaultDemand: defaultDemandStatus('READY') })),
          'demandRevisions.list': () => okResult(REVISIONS),
          'scenarios.create': () =>
            okResult({ scenario: scenario('v000001'), version: scenarioVersion('v000001') }, 201),
        },
      },
    },
    capture.spoken,
  );
  await screen.findByRole('region', { name: 'Area preparation' }, { timeout: 15_000 });
  await screen.findByText('Assumptions version', {}, { timeout: 15_000 });
  return view;
}
/** Presses Tab until `done` is true; fails after `max` presses. */
async function tabUntil(
  user: ReturnType<typeof userEvent.setup>,
  done: () => boolean,
  max = 120,
): Promise<void> {
  for (let i = 0; i < max && !done(); i += 1) await user.tab();
  expect(done()).toBe(true);
}
describe('Feature: 2d-editor default demand in a browser (Requirement 27)', () => {
  it('creates the base scenario in one keyboard step with the default demand (27.8, 27.18 local)', async () => {
    const user = userEvent.setup();
    const view = await openReadyArea();
    // The card is reached by Tab, then "Create base scenario" by Tab and Enter: no dialog.
    const region = screen.getByRole('region', { name: 'Area preparation' });
    await tabUntil(user, () => document.activeElement === region);
    await tabUntil(
      user,
      () => (document.activeElement as HTMLElement | null)?.textContent === 'Create base scenario',
    );
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(view.api.calls.filter((c) => c.id === 'scenarios.create')).toHaveLength(1);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    const sent = view.api.calls.filter((c) => c.id === 'scenarios.create')[0];
    expect(sent?.body).toEqual({
      name: 'Base scenario',
      areaId: AREA_ID,
      demandRevisionId: DEFAULT_DEMAND_ID,
    });
  });
  it('"Options" opens the dialog with the name prefilled and the default demand selected', async () => {
    const user = userEvent.setup();
    const view = await openReadyArea();
    const region = screen.getByRole('region', { name: 'Area preparation' });
    await tabUntil(user, () => document.activeElement === region);
    await tabUntil(
      user,
      () => (document.activeElement as HTMLElement | null)?.textContent === 'Options',
    );
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(document.activeElement).toBe(within(dialog).getByLabelText('Scenario name'));
    });
    expect((document.activeElement as HTMLInputElement).value).toBe('Base scenario');
    await user.keyboard('{Control>}a{/Control}Primer escenario');
    const def = within(dialog).getByRole<HTMLInputElement>('radio', {
      name: `${DEFAULT_DEMAND_ID} (synthetic, default)`,
    });
    expect(def.checked).toBe(true);
    await tabUntil(
      user,
      () => (document.activeElement as HTMLElement | null)?.textContent === 'Create',
    );
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(view.api.calls.filter((c) => c.id === 'scenarios.create')).toHaveLength(1);
    });
    const sent = view.api.calls.filter((c) => c.id === 'scenarios.create')[0];
    expect(sent?.body).toEqual({
      name: 'Primer escenario',
      areaId: AREA_ID,
      demandRevisionId: DEFAULT_DEMAND_ID,
    });
  });
  it('draws the default zones on the map and lets "Replace default demand" start a draft from them (24.3, 27.10)', async () => {
    const user = userEvent.setup();
    await openReadyArea();
    // Task 24.3: the default zones are visible without any user action, in the zone source.
    await waitFor(
      () => {
        const ids = zoneIds();
        expect(ids.length).toBeGreaterThan(0);
        expect(ids).toContain('zone-centro');
      },
      { timeout: 15_000 },
    );
    // They are listed, and the default stays uneditable: no delete or edit control on it.
    expect(screen.queryByRole('button', { name: /delete zone|edit default/i })).toBeNull();
    const replace = await screen.findByRole('button', { name: 'Replace default demand' });
    await waitFor(() => {
      expect(replace.matches(':disabled')).toBe(false);
    });
    await user.click(replace);
    await waitFor(() => {
      expect(document.activeElement?.id).toBe('ed-od-h');
    });
    // The zones are still drawn after replacing: the draft starts from the default zone set.
    expect(zoneIds().length).toBeGreaterThan(0);
  });
  it('axe with color-contrast finds nothing in the READY panel or the dialog (AA)', async () => {
    const user = userEvent.setup();
    await openReadyArea();
    const run = async (root: Element): Promise<void> => {
      const results = await axe.run(root, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      });
      expect(
        results.violations.map(
          (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
        ),
      ).toEqual([]);
    };
    await run(screen.getByRole('region', { name: 'Area preparation' }));
    await user.click(screen.getByRole('button', { name: 'Options' }));
    await run(await screen.findByRole('dialog'));
  });
});
