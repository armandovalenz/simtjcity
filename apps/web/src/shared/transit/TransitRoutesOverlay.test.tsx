// Overlay layers against a fake map (a labeled fake: no WebGL is exercised here).
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MapAttribution } from '../map/MapAttribution';
import { RuntimeConfigProvider, type RuntimeConfig } from '../config/runtime-config';
import { I18nProvider } from '../i18n/i18n';
import { parseTransitRoutes, parseTransitTerminals } from './transit-data';
import { collection, routeFeature, terminalFeature } from './transit-fixtures';
import {
  resolveBeforeId,
  TRANSIT_LAYER_LINE_GOOD,
  TRANSIT_LAYER_ROUTE_HIGHLIGHT,
  TRANSIT_LAYER_TERMINAL_FILL,
  TransitRoutesOverlay,
} from './TransitRoutesOverlay';
import type { TransitCatalogData } from './use-transit-catalog';

class FakeMap {
  layers: Array<{ id: string; type: string; before: string | undefined; filter?: unknown }> = [
    { id: 'road', type: 'line', before: undefined },
    { id: 'place-label', type: 'symbol', before: undefined },
    { id: 'vehicles', type: 'custom', before: undefined },
  ];
  sources = new Set<string>();
  handlers = new Map<string, (event: unknown) => void>();
  hits: unknown[] = [];
  getStyle() {
    return { layers: this.layers };
  }
  getLayer(id: string) {
    return this.layers.find((l) => l.id === id);
  }
  getSource(id: string) {
    return this.sources.has(id) ? {} : undefined;
  }
  addSource(id: string) {
    this.sources.add(id);
  }
  removeSource(id: string) {
    this.sources.delete(id);
  }
  addLayer(spec: { id: string; type: string; filter?: unknown }, before?: string) {
    const entry = { id: spec.id, type: spec.type, before, filter: spec.filter };
    const index =
      before === undefined ? this.layers.length : this.layers.findIndex((l) => l.id === before);
    this.layers.splice(index, 0, entry);
  }
  removeLayer(id: string) {
    this.layers = this.layers.filter((l) => l.id !== id);
  }
  setFilter(id: string, filter: unknown) {
    const layer = this.getLayer(id);
    if (layer !== undefined) layer.filter = filter;
  }
  getCanvas() {
    return { style: { cursor: '' } };
  }
  on(name: string, ...rest: unknown[]) {
    if (name === 'click') this.handlers.set(name, rest[0] as (event: unknown) => void);
  }
  off(name: string) {
    this.handlers.delete(name);
  }
  queryRenderedFeatures() {
    return this.hits;
  }
}

const fake = vi.hoisted((): { map: unknown } => ({ map: null }));
vi.mock('../map/MapProvider', () => ({
  useMap: () => ({ map: fake.map, status: 'ready', terrainSourceId: null }),
}));

function data(): TransitCatalogData {
  const routes = parseTransitRoutes(
    JSON.stringify(collection([routeFeature('r1', 'Op A'), routeFeature('r2', 'Op B')])),
  );
  const terminals = parseTransitTerminals(
    JSON.stringify(collection([terminalFeature('t1', 'Op A')])),
  );
  if (!routes.ok || !terminals.ok) throw new Error('fixture');
  return {
    catalogVersion: routes.value.catalogVersion,
    attribution: routes.value.attribution,
    license: null,
    routes: routes.value.collection,
    terminals: terminals.value.collection,
    operators: ['Op A', 'Op B'],
    skippedRoutes: 0,
    skippedTerminals: 0,
  };
}

const config = {
  tileAttribution: '© MapTiler © OpenStreetMap contributors',
} as unknown as RuntimeConfig;

function mount(map: FakeMap, props: Partial<Parameters<typeof TransitRoutesOverlay>[0]> = {}) {
  fake.map = map;
  const onSelect = vi.fn();
  const catalog = data();
  const view = (p: Partial<Parameters<typeof TransitRoutesOverlay>[0]>) => (
    <I18nProvider
      environment={{
        storage: null,
        languages: ['en-US'],
        document: { documentElement: { lang: '' } as HTMLElement },
      }}
    >
      <RuntimeConfigProvider config={config}>
        <MapAttribution />
        <TransitRoutesOverlay
          data={catalog}
          enabled
          hiddenOperators={[]}
          selection={null}
          onSelect={onSelect}
          {...props}
          {...p}
        />
      </RuntimeConfigProvider>
    </I18nProvider>
  );
  const utils = render(view(props));
  return { ...utils, onSelect, view };
}

describe('TransitRoutesOverlay (fake map)', () => {
  it('adds namespaced layers below the first label layer', () => {
    const map = new FakeMap();
    mount(map);
    const ids = map.layers.map((l) => l.id);
    const transit = ids.filter((id) => id.startsWith('transit-routes-'));
    expect(transit.length).toBeGreaterThanOrEqual(7);
    const labelIndex = ids.indexOf('place-label');
    for (const id of transit) expect(ids.indexOf(id)).toBeLessThan(labelIndex);
    expect(ids.indexOf('vehicles')).toBeGreaterThan(labelIndex);
    expect([...map.sources]).toEqual(['transit-routes-source', 'transit-terminals-source']);
  });

  it('honors beforeId when the layer exists and falls back otherwise', () => {
    const map = new FakeMap();
    expect(resolveBeforeId(map as never, 'vehicles')).toBe('vehicles');
    expect(resolveBeforeId(map as never, 'missing')).toBe('place-label');
    mount(map, { beforeId: 'vehicles' });
    const ids = map.layers.map((l) => l.id);
    expect(ids.indexOf(TRANSIT_LAYER_LINE_GOOD)).toBeLessThan(ids.indexOf('vehicles'));
    expect(ids.indexOf(TRANSIT_LAYER_LINE_GOOD)).toBeGreaterThan(ids.indexOf('place-label'));
  });

  it('adds nothing while disabled and removes everything when turned off', () => {
    const map = new FakeMap();
    const { rerender, view } = mount(map, { enabled: false });
    expect(map.layers.map((l) => l.id)).toEqual(['road', 'place-label', 'vehicles']);
    rerender(view({ enabled: true }));
    expect(map.layers.some((l) => l.id.startsWith('transit-routes-'))).toBe(true);
    rerender(view({ enabled: false }));
    expect(map.layers.map((l) => l.id)).toEqual(['road', 'place-label', 'vehicles']);
    expect(map.sources.size).toBe(0);
  });

  it('updates filters when an operator is hidden, without rebuilding layers', () => {
    const map = new FakeMap();
    const { rerender, view } = mount(map);
    const before = map.getLayer(TRANSIT_LAYER_LINE_GOOD);
    rerender(view({ hiddenOperators: ['Op B'] }));
    expect(map.getLayer(TRANSIT_LAYER_LINE_GOOD)).toBe(before);
    expect(JSON.stringify(map.getLayer(TRANSIT_LAYER_LINE_GOOD)?.filter)).toContain('["Op A"]');
    expect(JSON.stringify(map.getLayer(TRANSIT_LAYER_LINE_GOOD)?.filter)).not.toContain('Op B');
  });

  it('highlights the selected route', () => {
    const map = new FakeMap();
    const { rerender, view } = mount(map);
    rerender(view({ selection: { kind: 'route', id: 'r2', operator: 'Op B' } }));
    expect(map.getLayer(TRANSIT_LAYER_ROUTE_HIGHLIGHT)?.filter).toEqual([
      '==',
      ['get', 'routeId'],
      'r2',
    ]);
  });

  it('adds the catalog attribution to the map attribution while on, without repeating OSM', () => {
    const map = new FakeMap();
    const { rerender, view } = mount(map);
    expect(screen.getByText('Ruta 664 + ODbL')).toBeTruthy();
    expect(screen.getAllByText(/OpenStreetMap/)).toHaveLength(1);
    rerender(view({ enabled: false }));
    expect(screen.queryByText('Ruta 664 + ODbL')).toBeNull();
  });

  it('reports a clicked route and a clicked terminal', () => {
    const map = new FakeMap();
    const { onSelect } = mount(map);
    map.hits = [
      {
        layer: { id: TRANSIT_LAYER_LINE_GOOD },
        properties: { routeId: 'r1', operator: 'Op A' },
      },
    ];
    act(() => {
      map.handlers.get('click')?.({ point: { x: 10, y: 10 } });
    });
    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'route', id: 'r1', operator: 'Op A' });
    map.hits = [
      {
        layer: { id: TRANSIT_LAYER_TERMINAL_FILL },
        properties: { terminalId: 't1', operator: 'Op A' },
      },
    ];
    act(() => {
      map.handlers.get('click')?.({ point: { x: 10, y: 10 } });
    });
    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'terminal', id: 't1', operator: 'Op A' });
  });
});
