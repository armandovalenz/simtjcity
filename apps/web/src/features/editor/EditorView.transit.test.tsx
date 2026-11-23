// Transit reference layer inside the editor (map-editor-agent). jsdom has no WebGL, so the map is a
// labeled FakeMap injected by replacing `useMap`/`MapProvider` of the shell; everything else is
// the real editor and the real shared transit overlay.
//
// Coexistence of clicks: the editor and the transit overlay each register their own `click`
// listener on the map. The editor resolves a click through the Feature_Index (15 m tolerance) and
// dispatches only editor events; the transit overlay resolves it through rendered transit layers
// and only changes the transit selection (highlight + panel). Neither handler reads or writes the
// other's state, so the editor selection always survives a click that also hits a transit route.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAYER } from './map/layer-ids';
import { createFakeMap, type FakeMap } from './map/testing/fake-map';
import {
  captureAnnouncements,
  okResult,
  renderEditor,
  type EditorRender,
  type RenderOptions,
} from './testing/render';
import { collection, routeFeature, terminalFeature } from '../../shared/transit/transit-fixtures';
import { resetTransitCatalogCache } from '../../shared/transit/use-transit-catalog';

interface TransitFakeMap extends FakeMap {
  order: Array<{ id: string; type: string }>;
  filters: Map<string, unknown>;
  rendered: Array<{ layer: { id: string }; properties: Record<string, unknown> }>;
}

const hoisted = vi.hoisted(() => {
  const state: { current: object | null; status: string } = { current: null, status: 'loading' };
  return state;
});

vi.mock('../../shared/map/MapProvider', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../shared/map/MapProvider')>();
  return {
    ...original,
    useMap: () => ({
      map: hoisted.current,
      status: hoisted.status,
      terrainSourceId: null,
    }),
    MapProvider: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  };
});

/** A FakeMap that keeps real layer order (`beforeId` honoured) and the bits transit needs. */
function transitFakeMap(): TransitFakeMap {
  const base = createFakeMap();
  const order: TransitFakeMap['order'] = [
    { id: 'background', type: 'background' },
    { id: 'roads-base', type: 'line' },
    { id: 'place-labels', type: 'symbol' },
  ];
  const filters = new Map<string, unknown>();
  const rendered: TransitFakeMap['rendered'] = [];
  const baseAdd = base.addLayer.bind(base);
  const baseRemove = base.removeLayer.bind(base);
  const handlers = base.handlers;
  return Object.assign(base, {
    order,
    filters,
    rendered,
    addLayer(spec: { id: string; type: string; source: string }, beforeId?: string) {
      baseAdd(spec as never, beforeId);
      const at = beforeId === undefined ? -1 : order.findIndex((l) => l.id === beforeId);
      const entry = { id: spec.id, type: spec.type };
      if (at < 0) order.push(entry);
      else order.splice(at, 0, entry);
    },
    removeLayer(id: string) {
      baseRemove(id);
      const at = order.findIndex((l) => l.id === id);
      if (at >= 0) order.splice(at, 1);
    },
    getStyle: () => ({ layers: order.map((l) => ({ ...l })) }),
    setFilter(id: string, filter: unknown) {
      filters.set(id, filter);
    },
    getCanvas: () => document.createElement('canvas'),
    queryRenderedFeatures: () => rendered,
    // Layer-scoped listeners (mouseenter/mouseleave) are accepted and ignored; click is shared.
    on(type: string, a: unknown) {
      if (typeof a !== 'function') return;
      const set = handlers.get(type) ?? new Set();
      set.add(a as never);
      handlers.set(type, set);
    },
    off(type: string, a: unknown) {
      if (typeof a === 'function') handlers.get(type)?.delete(a as never);
    },
  });
}

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
  resetTransitCatalogCache();
  hoisted.current = null;
  hoisted.status = 'loading';
});
afterEach(() => {
  capture.restore();
});

const TRANSIT_IDS = ['transit-routes-casing', 'transit-routes-line-good'];

function catalogScene(): NonNullable<RenderOptions['scene']> {
  const respond = (call: { params: Record<string, string> | undefined }) =>
    okResult({
      role: call.params?.['role'] ?? '',
      url: `https://s3.example.invalid/${call.params?.['role'] ?? ''}`,
      expiresAt: '2099-01-01T00:00:00Z',
    });
  return {
    override: { 'transit.catalogArtifact': respond },
    fetchBodies: {
      transitRoutes: collection([routeFeature('r1', 'Op A')]),
      transitTerminals: collection([terminalFeature('t1', 'Op A')]),
    },
  };
}

async function open(o: RenderOptions = {}): Promise<EditorRender> {
  const view = renderEditor(o, capture.spoken);
  await screen.findByRole('listbox', {
    name: /road segments and intersections you can edit|tramos de calle/i,
  });
  return view;
}

const selectedFeatures = (): HTMLElement[] =>
  within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .filter((o) => o.getAttribute('aria-selected') === 'true');

const transitCalls = (view: EditorRender): number =>
  view.api.calls.filter((c) => c.id.startsWith('transit.')).length;

describe('Feature: 2d-editor transit reference layer', () => {
  it('renders the transit toggle, off by default, and fetches nothing while off', async () => {
    const view = await open();
    const toggle = screen.getByRole('button', { name: /transit/i });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(transitCalls(view)).toBe(0);
    // Only editor artifacts were fetched; no transit URL.
    expect(view.fetched.urls.length).toBeGreaterThan(0);
    expect(view.fetched.urls.some((u) => u.includes('transit'))).toBe(false);
  });

  it('the toggle comes after the editor panels in DOM (focus) order', async () => {
    await open();
    const toggle = screen.getByRole('button', { name: /transit/i });
    const list = screen.getByRole('listbox');
    expect(list.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('transit layers are inserted below every editor layer', async () => {
    const map = transitFakeMap();
    hoisted.current = map;
    hoisted.status = 'ready';
    const user = userEvent.setup();
    const view = await open({ scene: catalogScene() });
    await waitFor(() => {
      expect(map.getLayer(LAYER.edges)).toBeDefined();
    });
    await user.click(screen.getByRole('button', { name: /transit/i }));
    await waitFor(() => {
      expect(map.getLayer('transit-routes-line-good')).toBeDefined();
    });
    expect(transitCalls(view)).toBeGreaterThan(0);
    const ids = map.order.map((l) => l.id);
    const lowestEditor = Math.min(...Object.values(LAYER).map((id) => ids.indexOf(id)));
    expect(lowestEditor).toBeGreaterThanOrEqual(0);
    expect(ids[lowestEditor]).toBe(LAYER.edgesContext);
    for (const id of ids.filter((x) => x.startsWith('transit-routes-'))) {
      expect(ids.indexOf(id), id).toBeLessThan(lowestEditor);
    }
    // Basemap labels stay above the transit layers.
    for (const id of TRANSIT_IDS) expect(ids.indexOf(id)).toBeLessThan(ids.indexOf('place-labels'));
    // Layers vanish when toggled off again.
    await user.click(screen.getByRole('button', { name: /transit/i }));
    await waitFor(() => {
      expect(map.getLayer('transit-routes-line-good')).toBeUndefined();
    });
  });

  it('a click that hits an editor feature and a transit route keeps the editor selection', async () => {
    const map = transitFakeMap();
    hoisted.current = map;
    hoisted.status = 'ready';
    const user = userEvent.setup();
    await open({ scene: catalogScene() });
    await waitFor(() => {
      expect(map.getLayer(LAYER.edges)).toBeDefined();
    });
    await user.click(screen.getByRole('button', { name: /transit/i }));
    await waitFor(() => {
      expect(map.getLayer('transit-routes-line-good')).toBeDefined();
    });
    // Both listeners are on the same map.
    expect(map.handlers.get('click')?.size).toBe(2);
    map.rendered.push({
      layer: { id: 'transit-routes-line-good' },
      properties: { routeId: 'r1', operator: 'Op A' },
    });
    expect(selectedFeatures()).toHaveLength(0);
    // This point is on a road segment of the fixture and on a transit route (queryRenderedFeatures).
    map.emit('click', { point: { x: 1, y: 1 }, lngLat: { lng: -116.9995, lat: 32.5 } });
    await waitFor(() => {
      expect(selectedFeatures()).toHaveLength(1);
    });
    // The transit handler ran too (its selection is announced) and did not clear the editor's.
    expect(capture.spoken.some((s) => s.includes('Route r1'))).toBe(true);
    expect(selectedFeatures()).toHaveLength(1);
  });
});
