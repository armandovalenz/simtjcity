// Browser suite, task 19.11 (G-13): the zone, desire line and study area overlays on a real MapLibre
// map, axe with color-contrast on the Area_Mode, zone, demand and study area views, the focus trap
// and return of the Create_Scenario_Dialog and the demand switch dialog, and BoxHandle arrow keys
// that never pan the map. Real: MapLibre (WebGL2 through SwiftShader), native <dialog>, axe-core.
// Scripted: the Api_Client and the presigned artifact fetch (labeled fakes in testing/render.tsx).
import axe from 'axe-core';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// The Tailwind theme (ADR-012) includes the tokens and base styles and sizes the map frame.
import '../../shared/theme/theme.css';
import { useMap } from '../../shared';
import { setFocusedGateway } from './map/gateway-focus';
import { AUX_LAYER, AUX_SRC } from './map/layer-ids';
import { AREA_ID, DEMAND_ID, NET_ID, must } from './testing/fixtures';
import {
  captureAnnouncements,
  okResult,
  renderEditor,
  type EditorRender,
  type RenderOptions,
} from './testing/render';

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

interface MapLike {
  getStyle(): {
    layers: Array<{ id: string; type: string; paint?: Record<string, unknown> }>;
    sources: Record<string, { promoteId?: string }>;
  };
  getFeatureState(f: { source: string; id: string }): Record<string, boolean>;
  getCenter(): { lng: number; lat: number };
  getPaintProperty(layer: string, name: string): unknown;
  querySourceFeatures(
    source: string,
    options: { filter?: unknown },
  ): Array<{ properties: Record<string, unknown> }>;
}
let probed: MapLike | null = null;
function MapProbe(): ReactElement | null {
  const { map, status } = useMap();
  useEffect(() => {
    probed = status === 'ready' ? (map as unknown as MapLike) : null;
  }, [map, status]);
  return null;
}
const map = (): MapLike => must(probed, 'map');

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
  items: [
    {
      demandRevisionId: DEMAND_ID,
      networkRevisionId: NET_ID,
      zoneSetRevisionId: 'zones-test0001',
      synthetic: true,
      dataLabel: 'SYNTHETIC_DEMAND',
      createdAt: '2026-10-30T20:00:00Z',
    },
    {
      demandRevisionId: 'demand-test0002',
      networkRevisionId: NET_ID,
      zoneSetRevisionId: 'zones-test0001',
      synthetic: true,
      dataLabel: 'SYNTHETIC_DEMAND',
      createdAt: '2026-10-31T20:00:00Z',
    },
  ],
  nextCursor: null,
};

async function waitForMap(): Promise<void> {
  await waitFor(
    () => {
      expect(probed).not.toBeNull();
    },
    { timeout: 15_000 },
  );
}

async function open(o: RenderOptions = {}): Promise<EditorRender> {
  const view = renderEditor(
    {
      config: { tileStyleUrl: STYLE_URL },
      polyfillDialog: false,
      mapChildren: <MapProbe />,
      ...o,
      scene: {
        ...o.scene,
        override: { 'demandRevisions.list': () => okResult(REVISIONS), ...o.scene?.override },
      },
    },
    capture.spoken,
  );
  await screen.findByRole('listbox', {}, { timeout: 15_000 });
  await screen.findByRole(
    'list',
    { name: /Places in the active set|Lugares del conjunto/ },
    { timeout: 15_000 },
  );
  await waitForMap();
  await waitFor(() => {
    expect(
      map()
        .getStyle()
        .layers.some((l) => l.id === AUX_LAYER.zonesInternalOutline),
    ).toBe(true);
    expect(
      map()
        .getStyle()
        .layers.some((l) => l.id === AUX_LAYER.desireSolid),
    ).toBe(true);
  });
  return view;
}

async function expectNoViolations(root: Element | null = null): Promise<void> {
  const target =
    root ?? document.querySelector('section[aria-labelledby="ed-title"]') ?? document.body;
  const results = await axe.run(target, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
  });
  const message = results.violations
    .map(
      (v) =>
        `${v.id}: ${v.nodes
          .slice(0, 3)
          .map((n) => n.target.join(' '))
          .join(' | ')}`,
    )
    .join('\n');
  expect(results.violations, message).toEqual([]);
}

describe('Feature: 2d-editor zone and desire line overlays on a real map (Requirements 19.5 to 19.8, 23.2 to 23.4)', () => {
  it('adds the zone, gateway and desire sources with promoteId and puts line and fill layers below the labels', async () => {
    await open();
    const style = map().getStyle();
    for (const id of [AUX_SRC.zones, AUX_SRC.gateways, AUX_SRC.desire]) {
      expect(must(style.sources[id], id).promoteId).toBe('fid');
    }
    const order = style.layers.map((l) => l.id);
    const labels = order.indexOf('basemap-labels');
    for (const layer of style.layers) {
      if (!layer.id.startsWith('ed-')) continue;
      if (layer.type === 'line' || layer.type === 'fill')
        expect(order.indexOf(layer.id), layer.id).toBeLessThan(labels);
    }
    // The desire lines are offset to the right of travel by half their width (23.3).
    expect(map().getPaintProperty(AUX_LAYER.desireSolid, 'line-offset')).toEqual([
      '+',
      2,
      ['*', 0.5, ['get', 'widthPx']],
    ]);
    expect(map().getPaintProperty(AUX_LAYER.desireSolid, 'line-width')).toEqual(['get', 'widthPx']);
  });

  it('declutters the map (R9.1, R9.2, R9.7, R9.9)', async () => {
    localStorage.removeItem('simtj.editor.mapKeySeen');
    await open();
    const layers = map().getStyle().layers;
    expect(layers.some((l) => l.id === 'ed-gateway-label')).toBe(false);
    expect(layers.some((l) => l.id === AUX_LAYER.zonesLabel)).toBe(true);
    // The two always-on legends are gone; the Map key replaces them and is open on the first visit.
    expect(screen.queryByText(/^Solid outline: internal zone/)).toBeNull();
    expect(screen.queryByText(/^Line width shows vehicles per hour/)).toBeNull();
    const key = screen.getByRole('button', { name: 'Map key' });
    expect(key.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/^Solid outline: a place inside the study area\./)).toBeTruthy();
    // The truthfulness line stays whenever desire lines are drawn, with the key closed too.
    const short = screen.getAllByText('Synthetic demand: assumed volumes, not observed.');
    expect(short.length).toBeGreaterThan(0);
    const user = userEvent.setup();
    await user.click(key);
    expect(key.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getAllByText('Synthetic demand: assumed volumes, not observed.').length).toBe(
      short.length,
    );
    // Every zone feature carries its label text and a budget flag; the plan settles after the first
    // projection, so wait for it.
    await waitFor(() => {
      const features = map().querySourceFeatures(AUX_SRC.zones, {});
      expect(features.length).toBeGreaterThan(0);
      for (const f of features) {
        expect(typeof f.properties['text']).toBe('string');
        expect(typeof f.properties['labeled']).toBe('boolean');
      }
      // At most 12 labels are on (R9.4); a zone shows its name over its entrance and exit counts.
      const on = new Set(
        features.filter((f) => f.properties['labeled'] === true).map((f) => f.properties['fid']),
      );
      expect(on.size).toBeGreaterThan(0);
      expect(on.size).toBeLessThanOrEqual(12);
      expect(
        features.some((f) => /\n\d+ entrances, \d+ exits$/.test(String(f.properties['text']))),
      ).toBe(true);
    });
  });
  it('a focused gateway road shows the popover with street, state and place (R9.3)', async () => {
    await open();
    // The gateway rows moved into the Places and Entrances dialogs (a modal hides the map), so the
    // focused-gateway store is driven directly here; the popover is what is under test.
    act(() => {
      setFocusedGateway({ edgeId: 'F', zoneId: 'zone-otay' });
    });
    const popover = await screen.findByTestId('gateway-popover');
    expect(popover.textContent).toMatch(
      /^.+: (Cars enter here|Cars leave here|Cars enter and leave here|No traffic input)\. .+$/,
    );
    expect(popover.textContent).not.toMatch(/-?\d{6,}#?\d*/);
    act(() => {
      setFocusedGateway(null);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('gateway-popover')).toBeNull();
    });
  });
  it('highlighting a zone sets its feature state by zoneId', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: 'Show Otay on the map' }));
    await waitFor(() => {
      expect(map().getFeatureState({ source: AUX_SRC.zones, id: 'zone-otay' })).toMatchObject({
        selected: true,
      });
    });
  });
});

describe('Feature: 2d-editor dialogs and keyboard on a real browser (Requirements 24.15, 25.16, 18.6)', () => {
  it('the demand switch dialog traps focus, Cancel is focused and focus returns to "Change traffic setup"', async () => {
    const user = userEvent.setup();
    await open();
    const opener = screen.getByRole('button', { name: 'Change traffic setup' });
    await user.click(opener);
    await user.click(await screen.findByRole('radio', { name: 'demand-test0002 (synthetic)' }));
    await user.click(screen.getByRole('button', { name: 'Switch demand' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    for (let i = 0; i < 5; i += 1) {
      await user.tab();
      expect(dialog.contains(document.activeElement), `tab ${String(i)}`).toBe(true);
    }
    await expectNoViolations(dialog);
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement?.textContent).toMatch(/Change traffic setup|Switch demand/);
    });
  });

  it('the Create_Scenario_Dialog moves focus to the name, traps Tab and returns focus on Escape', async () => {
    const user = userEvent.setup();
    renderEditor(
      {
        config: { tileStyleUrl: STYLE_URL },
        polyfillDialog: false,
        mapChildren: <MapProbe />,
        query: `areaId=${AREA_ID}`,
        scene: { override: { 'demandRevisions.list': () => okResult(REVISIONS) } },
      },
      capture.spoken,
    );
    const open = await screen.findByRole('button', { name: 'Options' }, { timeout: 15_000 });
    await screen.findByText('Places zones-test0001', {}, { timeout: 15_000 });
    await user.click(open);
    const dialog = await screen.findByRole('dialog');
    expect(document.activeElement).toBe(within(dialog).getByLabelText('Scenario name'));
    await within(dialog).findByRole('radio', { name: `${DEMAND_ID} (synthetic)` });
    for (let i = 0; i < 6; i += 1) {
      await user.tab();
      expect(dialog.contains(document.activeElement), `tab ${String(i)}`).toBe(true);
    }
    await user.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    await expectNoViolations(dialog);
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Options' }));
    });
  });

  it('the Create_Scenario_Dialog is a real modal: top layer, styled backdrop, centered, Escape, axe', async () => {
    const user = userEvent.setup();
    renderEditor(
      {
        config: { tileStyleUrl: STYLE_URL },
        polyfillDialog: false,
        mapChildren: <MapProbe />,
        query: `areaId=${AREA_ID}`,
        scene: { override: { 'demandRevisions.list': () => okResult(REVISIONS) } },
      },
      capture.spoken,
    );
    const open = await screen.findByRole('button', { name: 'Options' }, { timeout: 15_000 });
    await screen.findByText('Places zones-test0001', {}, { timeout: 15_000 });
    await user.click(open);
    const dialog = await screen.findByRole('dialog');
    expect(document.querySelector('dialog:modal')).toBe(dialog);
    const backdrop = getComputedStyle(dialog, '::backdrop').backgroundColor;
    expect(backdrop).not.toBe('rgba(0, 0, 0, 0)');
    const style = getComputedStyle(dialog);
    expect(style.position).toBe('fixed');
    expect(parseFloat(style.paddingTop)).toBeGreaterThan(0);
    const box = dialog.getBoundingClientRect();
    expect(box.left).toBeGreaterThan(0);
    expect(box.top).toBeGreaterThan(0);
    expect(Math.abs(box.left + box.width / 2 - window.innerWidth / 2)).toBeLessThan(2);
    await within(dialog).findByRole('radio', { name: `${DEMAND_ID} (synthetic)` });
    await expectNoViolations(dialog);
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(document.querySelector('dialog:modal')).toBeNull();
    });
  });
  it('with no demand revision the dialog explains it and the link goes to the zones panel', async () => {
    const user = userEvent.setup();
    renderEditor(
      {
        config: { tileStyleUrl: STYLE_URL },
        polyfillDialog: false,
        mapChildren: <MapProbe />,
        query: `areaId=${AREA_ID}`,
        scene: { override: { 'demandRevisions.list': () => okResult({ items: [] }) } },
      },
      capture.spoken,
    );
    const open = await screen.findByRole('button', { name: 'Options' }, { timeout: 15_000 });
    await screen.findByText('Places zones-test0001', {}, { timeout: 15_000 });
    await user.click(open);
    const dialog = await screen.findByRole('dialog');
    expect(document.querySelector('dialog:modal')).toBe(dialog);
    await within(dialog).findByText(/First define the traffic zones/);
    expect(within(dialog).queryByRole('radio')).toBeNull();
    await expectNoViolations(dialog);
    await user.click(within(dialog).getByRole('button', { name: 'Go to zones and demand' }));
    await waitFor(() => {
      expect(document.querySelector('dialog:modal')).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement?.id).toBe('ed-zones-h');
    });
  });
  it('BoxHandle arrow keys move the box and never pan the map (18.6)', async () => {
    renderEditor(
      {
        role: 'simtj-admin',
        config: { tileStyleUrl: STYLE_URL },
        polyfillDialog: false,
        mapChildren: <MapProbe />,
        query: 'view=studyArea',
        scene: {
          override: {
            'fixtureBoundary.get': () =>
              okResult({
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
              }),
          },
        },
      },
      capture.spoken,
    );
    await waitForMap();
    const user = userEvent.setup();
    const handle = await screen.findByRole(
      'group',
      { name: 'Study area box' },
      { timeout: 15_000 },
    );
    const west = screen.getByLabelText<HTMLInputElement>('West longitude (degrees)');
    // Let the first camera fit finish, then compare the camera before and after the keys.
    let last = map().getCenter();
    await waitFor(
      async () => {
        await new Promise((r) => setTimeout(r, 250));
        const now = map().getCenter();
        const settled = now.lng === last.lng && now.lat === last.lat;
        last = now;
        expect(settled).toBe(true);
      },
      { timeout: 8000, interval: 50 },
    );
    const before = map().getCenter();
    const westBefore = Number(west.value);
    handle.focus();
    // Alt resizes the east and north edges (scenario-setup-ux R13.16), so the west edge only moves
    // with the two plain arrows.
    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowUp}{Alt>}{ArrowRight}{/Alt}');
    await waitFor(() => {
      expect(Number(west.value)).toBeCloseTo(westBefore + 0.0002, 7);
    });
    await new Promise((r) => setTimeout(r, 300));
    const after = map().getCenter();
    expect(after.lng).toBeCloseTo(before.lng, 9);
    expect(after.lat).toBeCloseTo(before.lat, 9);
    await expectNoViolations();
  });
});

describe.each(['en-US', 'es-MX'] as const)(
  'Feature: 2d-editor axe WCAG 2.2 AA with color-contrast, zones and demand, %s',
  (locale) => {
    it('has no violations with the zone list, the zone tool, the OD table and the desire line table (Admin)', async () => {
      await open({ locale, role: 'simtj-admin' });
      await expectNoViolations();
    });

    it('has no violations for a 3D Player (read-only zones and demand)', async () => {
      await open({ locale, role: 'simtj-player' });
      await expectNoViolations();
    });

    it('has no violations in Area_Mode', async () => {
      renderEditor(
        {
          locale,
          config: { tileStyleUrl: STYLE_URL },
          polyfillDialog: false,
          mapChildren: <MapProbe />,
          query: `areaId=${AREA_ID}`,
        },
        capture.spoken,
      );
      // The zone list is the body of step 2 of the Setup_Panel: open it.
      const places = await screen.findByRole('button', { name: /^2\./ }, { timeout: 15_000 });
      await userEvent.setup().click(places);
      await screen.findByRole(
        'list',
        { name: /Places in the active set|Lugares del conjunto/ },
        { timeout: 15_000 },
      );
      await waitForMap();
      await expectNoViolations();
    });
  },
);
