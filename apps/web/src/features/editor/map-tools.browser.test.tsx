// Browser suite, task 24.2: the map tools of the left rail on a real MapLibre map. Sentidos selects
// road segments only, Semáforos signalized intersections only, and Rutas / Paradas add the stops of
// a clicked road segment to the active route. Clicks are MapLibre `click` events fired on the map,
// the same path a pointer takes; the Api_Client and artifact fetch are labeled fakes.
// (Original header of the harness follows.)
// Browser suite (task 13 / 19.11 in part): the editor over a real MapLibre map, with axe.
// Real here: MapLibre (WebGL2 through SwiftShader), the overlay sources, layers, images and feature
// state, native <dialog> focus trapping and the keyboard path. Scripted: the Api_Client and the
// presigned artifact fetch (labeled fakes in testing/render.tsx). The style is a local data URL, so
// no tile request leaves the machine.
import { must } from './testing/fixtures';
import axe from 'axe-core';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// The Tailwind theme (ADR-012) includes the tokens and base styles and sizes the map frame.
import '../../shared/theme/theme.css';
import { useMap } from '../../shared';
import { LAYER, SRC } from './map/layer-ids';
import {
  captureAnnouncements,
  renderEditor,
  type EditorRender,
  type RenderOptions,
} from './testing/render';

// Local style: a background and one icon-only symbol layer standing for the basemap's labels.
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
    layers: Array<{ id: string; type: string }>;
    sources: Record<string, { promoteId?: string }>;
  };
  getFeatureState(f: { source: string; id: string }): Record<string, boolean>;
  hasImage(id: string): boolean;
  setStyle(style: unknown): void;
  once(type: string, fn: () => void): void;
  fire(type: string, event: unknown): void;
  getSource(id: string): unknown;
  loaded(): boolean;
  getCanvasContainer(): HTMLElement;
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

async function open(o: RenderOptions = {}): Promise<EditorRender> {
  const view = renderEditor(
    { config: { tileStyleUrl: STYLE_URL }, polyfillDialog: false, mapChildren: <MapProbe />, ...o },
    capture.spoken,
  );
  await screen.findByRole('listbox');
  await waitFor(
    () => {
      expect(probed).not.toBeNull();
    },
    { timeout: 15_000 },
  );
  // The overlay installs in an effect after the map is ready.
  await waitFor(() => {
    expect(
      must(probed)
        .getStyle()
        .layers.some((l) => l.id === LAYER.edges),
    ).toBe(true);
  });
  return view;
}

const map = (): MapLike => {
  if (probed === null) throw new Error('map not ready');
  return probed;
};

async function expectNoViolations(): Promise<void> {
  const root = document.querySelector('section[aria-labelledby="ed-title"]') ?? document.body;
  const results = await axe.run(root, {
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

const A = { lng: -117.0, lat: 32.5 };
const B = { lng: -116.999, lat: 32.5 };
const MID_E = { lng: -116.9995, lat: 32.5 };
const MID_L = { lng: -116.9985, lat: 32.5 };
// Edge F (c to d) has no bus stop in the fixture.
const MID_F = { lng: -116.9975, lat: 32.5 };
const click = (lngLat: { lng: number; lat: number }): void => {
  map().fire('click', { lngLat });
};
/** React flushes the batched updates of a non-React event within a frame; two frames are a bound. */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 2; i += 1) await new Promise((r) => requestAnimationFrame(r));
};
const selected = (source: string, id: string): boolean | undefined =>
  map().getFeatureState({ source, id })['selected'];

describe('Feature: 2d-editor map tools on a real map (Requirement 28.6, task 24.2)', () => {
  it('Directions selects road segments only: a click on an intersection selects nothing', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: /Directions/ }));
    click(B);
    await flush();
    expect(
      screen.getByText('Select a road segment or an intersection on the map or in the list.'),
    ).toBeTruthy();
    expect(selected(SRC.junctions, 'b')).toBeUndefined();
    click(MID_E);
    await waitFor(() => {
      expect(selected(SRC.edges, 'E')).toBe(true);
    });
    expect(screen.getByRole('radiogroup', { name: /direction/i })).toBeTruthy();
  });

  it('Signals selects signalized intersections only and says why an unsignalized one is refused', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: /Signals/ }));
    click(MID_E);
    await flush();
    expect(selected(SRC.edges, 'E')).toBeUndefined();
    expect(screen.queryByRole('slider')).toBeNull();
    click(A);
    await screen.findByText('That intersection has no traffic signal.');
    expect(selected(SRC.junctions, 'a')).toBeUndefined();
    click(B);
    await waitFor(() => {
      expect(selected(SRC.junctions, 'b')).toBe(true);
    });
    expect(await screen.findByRole('slider', { name: /Phase phase-0 duration/ })).toBeTruthy();
  });

  it('Routes adds the stops of a clicked road segment to the active route, and says when there are none', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: /Routes/ }));
    // A route needs two stops, so a new draft is built by clicking two road segments.
    await user.click(screen.getByRole('button', { name: 'New bus route' }));
    const stops = (): string[] => {
      const list = screen.queryByRole('list', { name: 'Stops in travel order' });
      return list === null
        ? []
        : within(list)
            .queryAllByRole('listitem')
            .map((li) => (li.querySelector('button')?.textContent ?? '').replace(/\s*↗$/, ''));
    };
    click(MID_E);
    await screen.findByText('Added stop stop-a.');
    await waitFor(() => {
      expect(stops()).toEqual(['stop-a']);
    });
    click(MID_L);
    await screen.findByText('Added stop stop-b.');
    await waitFor(() => {
      expect(stops()).toEqual(['stop-a', 'stop-b']);
    });
    // A click on a segment without stops changes nothing.
    click(MID_F);
    await screen.findByText('This road segment has no bus stop.');
    await flush();
    expect(stops()).toEqual(['stop-a', 'stop-b']);
  });

  it('hover shows a pointer cursor over a clickable road segment and clears it elsewhere (24.3)', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: /Directions/ }));
    const canvas = map().getCanvasContainer();
    map().fire('mousemove', { lngLat: MID_E, point: { x: 10, y: 10 } });
    await waitFor(() => {
      expect(canvas.style.cursor).toBe('pointer');
    });
    map().fire('mousemove', { lngLat: { lng: -116.9985, lat: 32.502 }, point: { x: 20, y: 20 } });
    await waitFor(() => {
      expect(canvas.style.cursor).toBe('');
    });
  });

  it('has no axe violations with the map chrome, the status bar and the inspector (AA)', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('option', { name: /^Road segment: Avenida Revolución/ }));
    await expectNoViolations();
  });

  it('the status bar follows the pointer and counts pending changes', async () => {
    const user = userEvent.setup();
    await open();
    expect(screen.getByTestId('status-pending').textContent).toBe('No pending changes');
    map().fire('mousemove', { lngLat: MID_E, point: { x: 10, y: 10 } });
    await waitFor(() => {
      expect(screen.getByTestId('status-cursor').textContent).toBe(
        'Cursor: 32.50000°N, 116.99950°W',
      );
    });
    await user.click(screen.getByRole('option', { name: /^Road segment: Avenida Revolución/ }));
    await user.click(screen.getByRole('radio', { name: 'One-way (forward)' }));
    await waitFor(() => {
      expect(screen.getByTestId('status-pending').textContent).toBe('1 pending changes');
    });
  });
});
