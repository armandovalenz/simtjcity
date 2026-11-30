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
  querySourceFeatures(
    source: string,
    options?: { filter?: unknown },
  ): Array<{ id?: string | number; properties: Record<string, unknown> }>;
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
/** Properties of one feature of an overlay GeoJSON source, as the map holds them. */
function featureOf(source: string, id: string): Record<string, unknown> | undefined {
  const data = (
    map().getSource(source) as
      { serialize(): { data?: { features?: Array<Record<string, unknown>> } } } | undefined
  )?.serialize().data;
  const feature = data?.features?.find((f) => f['id'] === id);
  return feature?.['properties'] as Record<string, unknown> | undefined;
}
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

  it('Signals selects a signalized intersection and adds a signal at one without (Requirement 31)', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: /Signals/ }));
    // A click on a road segment is not a click on an intersection.
    click(MID_E);
    await flush();
    expect(selected(SRC.edges, 'E')).toBeUndefined();
    expect(screen.queryByRole('slider')).toBeNull();
    // An intersection with a signal is selected, with its timing and a remove button.
    click(B);
    await waitFor(() => {
      expect(selected(SRC.junctions, 'b')).toBe(true);
    });
    expect(await screen.findByRole('slider', { name: /Phase phase-0 duration/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove traffic signal' })).toBeTruthy();
    expect(screen.getByTestId('status-pending').textContent).toBe('No pending changes');
    // One without a signal gets one, and the map and the Inspector show it.
    click(A);
    await screen.findByText('Traffic signal added at intersection a.');
    await waitFor(() => {
      expect(screen.getByTestId('status-pending').textContent).toBe('1 pending changes');
    });
    expect(selected(SRC.junctions, 'a')).toBe(true);
    expect(screen.getByText('Traffic signal, added in this draft')).toBeTruthy();
    expect(screen.queryByRole('slider')).toBeNull();
    expect(featureOf(SRC.junctions, 'a')?.['signalized']).toBe(true);
    expect(featureOf(SRC.signalChanges, 'a')).toMatchObject({ change: 'added', mark: '+' });
    // Undo from the toolbar removes it from the map again.
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      expect(featureOf(SRC.junctions, 'a')?.['signalized']).toBe(false);
    });
    expect(featureOf(SRC.signalChanges, 'a')).toBeUndefined();
    await user.click(screen.getByRole('button', { name: 'Redo' }));
    await waitFor(() => {
      expect(featureOf(SRC.junctions, 'a')?.['signalized']).toBe(true);
    });
  });
  it('Remove traffic signal in the Inspector hides the signal on the map, and restore brings it back', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: /Signals/ }));
    click(B);
    await user.click(await screen.findByRole('button', { name: 'Remove traffic signal' }));
    await waitFor(() => {
      expect(featureOf(SRC.junctions, 'b')?.['signalized']).toBe(false);
    });
    expect(featureOf(SRC.signalChanges, 'b')).toMatchObject({ change: 'removed' });
    expect(screen.queryByRole('slider')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Restore traffic signal' }));
    await waitFor(() => {
      expect(featureOf(SRC.junctions, 'b')?.['signalized']).toBe(true);
    });
    expect(featureOf(SRC.signalChanges, 'b')).toBeUndefined();
  });
  it('the cursor says what a click would do, follows edits and resets on a tool change', async () => {
    const user = userEvent.setup();
    await open();
    const canvas = map().getCanvasContainer();
    const hover = (lngLat: { lng: number; lat: number }): void => {
      map().fire('mousemove', { lngLat, point: { x: 10, y: 10 } });
    };
    await user.click(screen.getByRole('button', { name: /Signals/ }));
    hover(A);
    await waitFor(() => {
      expect(canvas.style.cursor).toBe('copy');
    });
    hover(B);
    await waitFor(() => {
      expect(canvas.style.cursor).toBe('pointer');
    });
    hover({ lng: -116.9985, lat: 32.502 });
    await waitFor(() => {
      expect(canvas.style.cursor).toBe('');
    });
    // The add makes the same spot a signalized one, without the pointer moving.
    hover(A);
    await waitFor(() => {
      expect(canvas.style.cursor).toBe('copy');
    });
    click(A);
    await waitFor(() => {
      expect(canvas.style.cursor).toBe('pointer');
    });
    // The intersection d is outside the study area: not-allowed.
    hover({ lng: -116.997, lat: 32.5 });
    await waitFor(() => {
      expect(canvas.style.cursor).toBe('not-allowed');
    });
    // A tool change recomputes the cursor over the same spot with the new tool's rule: the end of
    // road segment F (outside the study area) is not-allowed for Directions.
    await user.click(screen.getByRole('button', { name: /Directions/ }));
    await waitFor(() => {
      expect(canvas.style.cursor).toBe('not-allowed');
    });
    hover(MID_F);
    await waitFor(() => {
      expect(canvas.style.cursor).toBe('not-allowed');
    });
    hover(MID_E);
    await waitFor(() => {
      expect(canvas.style.cursor).toBe('pointer');
    });
    map().fire('mouseout', {});
    await waitFor(() => {
      expect(canvas.style.cursor).toBe('');
    });
  });
  it('the Routes cursor adds only where a stop can be added', async () => {
    const user = userEvent.setup();
    await open();
    const canvas = map().getCanvasContainer();
    await user.click(screen.getByRole('button', { name: /Routes/ }));
    map().fire('mousemove', { lngLat: MID_E, point: { x: 10, y: 10 } });
    await waitFor(() => {
      expect(canvas.style.cursor).toBe('copy');
    });
    map().fire('mousemove', { lngLat: MID_F, point: { x: 10, y: 10 } });
    await waitFor(() => {
      expect(canvas.style.cursor).toBe('not-allowed');
    });
  });
  it('a read-only role gets not-allowed over an intersection that would take a signal', async () => {
    const user = userEvent.setup();
    await open({ role: 'simtj-player' });
    await user.click(screen.getByRole('button', { name: /Signals/ }));
    map().fire('mousemove', { lngLat: A, point: { x: 10, y: 10 } });
    await waitFor(() => {
      expect(map().getCanvasContainer().style.cursor).toBe('not-allowed');
    });
    click(A);
    await screen.findByText('A traffic signal cannot be added right now.');
    expect(screen.getByTestId('status-pending').textContent).toBe('No pending changes');
  });
  it('the cursor is reset when the editor unmounts', async () => {
    const user = userEvent.setup();
    await open();
    const canvas = map().getCanvasContainer();
    await user.click(screen.getByRole('button', { name: /Signals/ }));
    map().fire('mousemove', { lngLat: A, point: { x: 10, y: 10 } });
    await waitFor(() => {
      expect(canvas.style.cursor).toBe('copy');
    });
    cleanup();
    expect(canvas.style.cursor).toBe('');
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
