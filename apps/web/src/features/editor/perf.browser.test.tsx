// Task 20.1: the performance marks in a real browser (headless Chromium, WebGL2 through SwiftShader,
// Vitest browser mode on a dev build). Over the committed Zona Río reference network it collects
// the logged `editor.perf.*` entries and prints them as `PERF {...}` for PERFORMANCE.md. These are
// test-environment numbers, not the production-build measurements of Requirement 14.1; they show
// the marks fire and give a first order of magnitude. Scripted Api_Client and fetch (labeled fakes).
import { CURRENT_SCHEMA_VERSION } from '@simtj/contracts';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// The Tailwind theme (ADR-012) includes the tokens and base styles and sizes the map frame.
import '../../shared/theme/theme.css';
import { useMap } from '../../shared';
import featureIndexText from '../../../../../fixtures/zona-rio/reference/feature-index.json?raw';
import indexText from '../../../../../fixtures/zona-rio/reference/network-id-index.json?raw';
import roadsText from '../../../../../fixtures/zona-rio/reference/roads.geojson?raw';
import { LAYER } from './map/layer-ids';
import { must, scenario, scenarioVersion, studyArea } from './testing/fixtures';
import {
  captureAnnouncements,
  errorResult,
  okResult,
  renderEditor,
  type EditorRender,
} from './testing/render';

const roads = JSON.parse(roadsText) as {
  networkRevisionId: string;
  features: Array<{
    id: string;
    geometry: { type: string; coordinates: unknown };
    properties: { kind: string; signalized?: boolean };
  }>;
};
const NET = roads.networkRevisionId;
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
  getStyle(): { layers: Array<{ id: string }> };
  fire(type: string, event: unknown): void;
}
let probed: MapLike | null = null;
function MapProbe(): ReactElement | null {
  const { map, status } = useMap();
  useEffect(() => {
    probed = status === 'ready' ? map : null;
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

function perfEntries(view: EditorRender): Array<{ event: string; durationMs: number }> {
  return (view.logger.entries as unknown as Array<Record<string, unknown>>)
    .filter((e) => typeof e['event'] === 'string' && e['event'].startsWith('editor.perf.'))
    .map((e) => ({ event: e['event'] as string, durationMs: e['durationMs'] as number }));
}

describe('Feature: 2d-editor performance marks (Requirement 14.1)', () => {
  it('logs parse, first overlay, click to highlight and edit transition times on the Zona Río network', async () => {
    const user = userEvent.setup();
    const view = renderEditor(
      {
        config: { tileStyleUrl: STYLE_URL },
        polyfillDialog: false,
        mapChildren: <MapProbe />,
        scene: {
          patchSet: {
            schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
            baseNetworkRevisionId: NET,
            operations: [],
          },
          override: {
            'scenarios.get': () => okResult(scenario('v000001', NET)),
            'versions.get': () => okResult(scenarioVersion('v000001', 0, NET)),
            'areas.get': () => okResult(studyArea({ networkRevisionId: NET })),
            'zoneSets.list': () => okResult({ items: [], nextCursor: null }),
            'demandRevisions.get': () => errorResult('NOT_FOUND', { status: 404 }),
          },
          fetchBodies: {
            roads,
            networkIdIndex: JSON.parse(indexText) as unknown,
            featureIndex: JSON.parse(featureIndexText) as unknown,
          },
        },
      },
      capture.spoken,
    );
    await screen.findByRole('listbox', {}, { timeout: 15_000 });
    await waitFor(
      () => {
        expect(probed?.getStyle().layers.some((l) => l.id === LAYER.edges)).toBe(true);
      },
      { timeout: 15_000 },
    );
    // A click at the midpoint of the first edge, then a signal edit through the UI.
    const edge = must(
      roads.features.find((f) => f.properties.kind === 'edge' && f.geometry.type === 'LineString'),
    );
    const [a, b] = edge.geometry.coordinates as [[number, number], [number, number]];
    must(probed).fire('click', { lngLat: { lng: (a[0] + b[0]) / 2, lat: (a[1] + b[1]) / 2 } });
    await waitFor(() => {
      expect(perfEntries(view).some((e) => e.event === 'editor.perf.clickToHighlight')).toBe(true);
    });
    // A direction edit on the first listed road segment: whichever one-way state is not checked.
    const firstRoad = screen
      .getAllByRole('option')
      .find((o) => o.textContent.startsWith('Road segment:'));
    await user.click(must(firstRoad));
    const radios = await screen.findAllByRole('radio');
    const target = must(radios.find((r) => !(r as HTMLInputElement).checked));
    await user.click(target);
    await waitFor(() => {
      expect(perfEntries(view).some((e) => e.event === 'editor.perf.editTransition')).toBe(true);
    });
    const entries = perfEntries(view);
    // eslint-disable-next-line no-console -- the measurement is the output (PERFORMANCE.md).
    console.log(`PERF ${JSON.stringify({ features: roads.features.length, entries })}`);
    for (const event of [
      'editor.perf.parse.roads',
      'editor.perf.parse.featureIndex',
      'editor.perf.firstOverlay',
      'editor.perf.clickToHighlight',
      'editor.perf.editTransition',
    ]) {
      const hit = entries.find((e) => e.event === event);
      expect(hit, event).toBeDefined();
      expect(Number.isFinite(hit?.durationMs)).toBe(true);
    }
    // The perf entries carry only the event, the duration and the level.
    for (const e of view.logger.entries as unknown as Array<Record<string, unknown>>) {
      if (typeof e['event'] === 'string' && e['event'].startsWith('editor.perf.')) {
        expect(Object.keys(e).sort()).toEqual(['durationMs', 'event', 'level']);
      }
    }
  });

  it('logs the box update and demand transition times', async () => {
    const user = userEvent.setup();
    const view = renderEditor(
      { role: 'simtj-admin', config: { tileStyleUrl: STYLE_URL }, polyfillDialog: false },
      capture.spoken,
    );
    // The trips table is edited in a dialog now: open it first.
    await user.click(
      await screen.findByRole('button', { name: 'Edit trips between places' }, { timeout: 15_000 }),
    );
    const vph = await screen.findByLabelText(
      'Centro to Otay, Car, vehicles per hour',
      {},
      { timeout: 15_000 },
    );
    await user.clear(vph);
    await user.type(vph, '140{Enter}');
    cleanup();
    const study = renderEditor(
      {
        role: 'simtj-admin',
        config: { tileStyleUrl: STYLE_URL },
        polyfillDialog: false,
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
    const handle = await screen.findByRole(
      'group',
      { name: 'Study area box' },
      { timeout: 15_000 },
    );
    handle.focus();
    await user.keyboard('{ArrowRight}{ArrowUp}{Shift>}{ArrowRight}{/Shift}');
    const entries = [...perfEntries(view), ...perfEntries(study)];
    // eslint-disable-next-line no-console -- the measurement is the output (PERFORMANCE.md).
    console.log(`PERF ${JSON.stringify({ entries })}`);
    expect(entries.some((e) => e.event === 'editor.perf.demandTransition')).toBe(true);
    expect(
      entries.filter((e) => e.event === 'editor.perf.boxUpdate').length,
    ).toBeGreaterThanOrEqual(3);
  });
});
