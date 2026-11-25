// TransitRoutesOverlay: draws the transit reference catalog on the shared map. Renders no DOM; it
// adds MapLibre sources and layers through `useMap()`, below the label layers (or below `beforeId`).
// All layer and source ids start with `transit-routes-`. Clicking a line or terminal reports the
// selection; the keyboard path is the list in `TransitRoutesPanel`.
import { useEffect, useMemo, useRef, type ReactElement } from 'react';
import { registerExtraAttribution } from '../map/extra-attribution';
import { useMap } from '../map/MapProvider';
import type { FilterSpecification, LayerSpecification, MlMap } from '../map/maplibre';
import type { TransitCatalogData } from './use-transit-catalog';
import {
  colorMatchExpression,
  deriveTransitVisibility,
  operatorColors,
  type TransitSelection,
} from './transit-visibility';

export const TRANSIT_SOURCE_ROUTES = 'transit-routes-source';
export const TRANSIT_SOURCE_TERMINALS = 'transit-terminals-source';
export const TRANSIT_LAYER_TERMINAL_FILL = 'transit-routes-terminal-fill';
export const TRANSIT_LAYER_TERMINAL_OUTLINE = 'transit-routes-terminal-outline';
export const TRANSIT_LAYER_CASING = 'transit-routes-casing';
export const TRANSIT_LAYER_LINE_GOOD = 'transit-routes-line-good';
export const TRANSIT_LAYER_LINE_REVIEW = 'transit-routes-line-review';
export const TRANSIT_LAYER_LINE_FAILED = 'transit-routes-line-failed';
export const TRANSIT_LAYER_ROUTE_HIGHLIGHT = 'transit-routes-highlight';
export const TRANSIT_LAYER_TERMINAL_HIGHLIGHT = 'transit-routes-terminal-highlight';
export const TRANSIT_ATTRIBUTION_ID = 'transit-routes';

const LINE_LAYERS = [
  TRANSIT_LAYER_CASING,
  TRANSIT_LAYER_LINE_GOOD,
  TRANSIT_LAYER_LINE_REVIEW,
  TRANSIT_LAYER_LINE_FAILED,
] as const;
const ALL_LAYERS = [
  TRANSIT_LAYER_TERMINAL_FILL,
  TRANSIT_LAYER_TERMINAL_OUTLINE,
  ...LINE_LAYERS,
  TRANSIT_LAYER_ROUTE_HIGHLIGHT,
  TRANSIT_LAYER_TERMINAL_HIGHLIGHT,
] as const;

const WIDTH = ['interpolate', ['linear'], ['zoom'], 10, 1, 14, 2.5, 18, 6];
const CASING_WIDTH = ['interpolate', ['linear'], ['zoom'], 10, 2.5, 14, 4.5, 18, 9];
const HIGHLIGHT_WIDTH = ['interpolate', ['linear'], ['zoom'], 10, 4, 14, 7, 18, 12];

export interface TransitRoutesOverlayProps {
  data: TransitCatalogData | null;
  /** Layers exist only while true. */
  enabled: boolean;
  hiddenOperators: readonly string[];
  selection: TransitSelection | null;
  onSelect: (selection: TransitSelection | null) => void;
  /**
   * Insert every overlay layer below this layer id (for example a vehicle layer). When absent or
   * not in the style, the overlay goes below the first label layer.
   */
  beforeId?: string;
}

/** The layer id to insert before: `beforeId` if present in the style, else the first label layer. */
export function resolveBeforeId(map: MlMap, beforeId: string | undefined): string | undefined {
  if (beforeId !== undefined && map.getLayer(beforeId) !== undefined) return beforeId;
  const layers = map.getStyle().layers;
  return layers.find((layer) => layer.type === 'symbol')?.id;
}

function asFilter(value: unknown[]): FilterSpecification {
  return value as unknown as FilterSpecification;
}
function layer(spec: Record<string, unknown>): LayerSpecification {
  return spec as unknown as LayerSpecification;
}

function removeAll(map: MlMap): void {
  for (const id of ALL_LAYERS) if (map.getLayer(id) !== undefined) map.removeLayer(id);
  for (const id of [TRANSIT_SOURCE_ROUTES, TRANSIT_SOURCE_TERMINALS]) {
    if (map.getSource(id) !== undefined) map.removeSource(id);
  }
}

function selectionFilter(selection: TransitSelection | null, kind: 'route' | 'terminal') {
  const property = kind === 'route' ? 'routeId' : 'terminalId';
  const id = selection?.kind === kind ? selection.id : '';
  return asFilter(['==', ['get', property], id]);
}

function readSelection(
  properties: Record<string, unknown> | null | undefined,
  kind: 'route' | 'terminal',
) {
  if (properties === null || properties === undefined) return null;
  const id = properties[kind === 'route' ? 'routeId' : 'terminalId'];
  const operator = properties['operator'];
  if (typeof id !== 'string' || typeof operator !== 'string') return null;
  return { kind, id, operator } satisfies TransitSelection;
}

export function TransitRoutesOverlay(props: TransitRoutesOverlayProps): ReactElement | null {
  const { data, enabled, hiddenOperators, selection, onSelect, beforeId } = props;
  const { map, status } = useMap();
  const active = enabled && data !== null && map !== null && status === 'ready';
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  // The latest filter inputs, read when layers are created so a rebuild starts in the right state.
  const latest = useRef({ hiddenOperators, selection });
  latest.current = { hiddenOperators, selection };

  const colors = useMemo(() => operatorColors(data?.operators ?? []), [data]);
  const visibility = useMemo(
    () =>
      deriveTransitVisibility({
        enabled,
        operators: data?.operators ?? [],
        hiddenOperators,
      }),
    [enabled, data, hiddenOperators],
  );
  const filterKey = visibility.visibleOperators.join('\u0000');

  // Sources and layers.
  useEffect(() => {
    if (!active) return undefined;
    removeAll(map);
    const before = resolveBeforeId(map, beforeId);
    const color = colorMatchExpression(colors);
    const operatorFilter = deriveTransitVisibility({
      enabled: true,
      operators: data.operators,
      hiddenOperators: latest.current.hiddenOperators,
    }).operatorFilter;
    const tier = (name: string): FilterSpecification =>
      asFilter(['all', operatorFilter, ['==', ['get', 'tier'], name]]);

    map.addSource(TRANSIT_SOURCE_ROUTES, { type: 'geojson', data: data.routes as never });
    const add = (spec: Record<string, unknown>): void => {
      map.addLayer(layer(spec), before);
    };
    if (data.terminals !== null) {
      map.addSource(TRANSIT_SOURCE_TERMINALS, { type: 'geojson', data: data.terminals as never });
      add({
        id: TRANSIT_LAYER_TERMINAL_FILL,
        type: 'fill',
        source: TRANSIT_SOURCE_TERMINALS,
        filter: operatorFilter,
        paint: {
          'fill-color': color,
          'fill-opacity': ['case', ['==', ['get', 'kind'], 'EXCLUDED'], 0.08, 0.28],
        },
      });
      add({
        id: TRANSIT_LAYER_TERMINAL_OUTLINE,
        type: 'line',
        source: TRANSIT_SOURCE_TERMINALS,
        filter: operatorFilter,
        paint: { 'line-color': color, 'line-width': 1.5, 'line-opacity': 0.9 },
      });
    }
    add({
      id: TRANSIT_LAYER_CASING,
      type: 'line',
      source: TRANSIT_SOURCE_ROUTES,
      filter: operatorFilter,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#1a1a1a', 'line-opacity': 0.55, 'line-width': CASING_WIDTH },
    });
    add({
      id: TRANSIT_LAYER_ROUTE_HIGHLIGHT,
      type: 'line',
      source: TRANSIT_SOURCE_ROUTES,
      filter: selectionFilter(latest.current.selection, 'route'),
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.9, 'line-width': HIGHLIGHT_WIDTH },
    });
    add({
      id: TRANSIT_LAYER_LINE_GOOD,
      type: 'line',
      source: TRANSIT_SOURCE_ROUTES,
      filter: tier('good'),
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': color, 'line-width': WIDTH },
    });
    add({
      id: TRANSIT_LAYER_LINE_REVIEW,
      type: 'line',
      source: TRANSIT_SOURCE_ROUTES,
      filter: tier('review'),
      layout: { 'line-join': 'round' },
      paint: { 'line-color': color, 'line-width': WIDTH, 'line-dasharray': [3, 2] },
    });
    add({
      id: TRANSIT_LAYER_LINE_FAILED,
      type: 'line',
      source: TRANSIT_SOURCE_ROUTES,
      filter: tier('failed'),
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': color,
        'line-width': WIDTH,
        'line-opacity': 0.6,
        'line-dasharray': [0.5, 2],
      },
    });
    if (data.terminals !== null) {
      add({
        id: TRANSIT_LAYER_TERMINAL_HIGHLIGHT,
        type: 'line',
        source: TRANSIT_SOURCE_TERMINALS,
        filter: selectionFilter(latest.current.selection, 'terminal'),
        paint: { 'line-color': '#ffffff', 'line-width': 4 },
      });
    }
    return () => {
      removeAll(map);
    };
  }, [active, map, data, colors, beforeId]);

  // Operator filter and selection highlight, without rebuilding layers.
  useEffect(() => {
    if (!active) return;
    const operatorFilter = visibility.operatorFilter;
    const tier = (name: string): FilterSpecification =>
      asFilter(['all', operatorFilter, ['==', ['get', 'tier'], name]]);
    const set = (id: string, filter: FilterSpecification): void => {
      if (map.getLayer(id) !== undefined) map.setFilter(id, filter);
    };
    set(TRANSIT_LAYER_TERMINAL_FILL, asFilter(operatorFilter));
    set(TRANSIT_LAYER_TERMINAL_OUTLINE, asFilter(operatorFilter));
    set(TRANSIT_LAYER_CASING, asFilter(operatorFilter));
    set(TRANSIT_LAYER_LINE_GOOD, tier('good'));
    set(TRANSIT_LAYER_LINE_REVIEW, tier('review'));
    set(TRANSIT_LAYER_LINE_FAILED, tier('failed'));
    set(TRANSIT_LAYER_ROUTE_HIGHLIGHT, selectionFilter(selection, 'route'));
    set(TRANSIT_LAYER_TERMINAL_HIGHLIGHT, selectionFilter(selection, 'terminal'));
    // `filterKey` stands for the visible operator list.
  }, [active, map, filterKey, selection]);

  // Attribution while the overlay is on the map.
  useEffect(() => {
    if (!active) return undefined;
    return registerExtraAttribution(TRANSIT_ATTRIBUTION_ID, data.attribution);
  }, [active, data]);

  // Pointer selection and cursor.
  useEffect(() => {
    if (!active) return undefined;
    const onClick = (event: { point: { x: number; y: number } }): void => {
      const layers = [
        ...LINE_LAYERS.filter((id) => id !== TRANSIT_LAYER_CASING),
        TRANSIT_LAYER_TERMINAL_FILL,
      ].filter((id) => map.getLayer(id) !== undefined);
      if (layers.length === 0) return;
      const { x, y } = event.point;
      const hits = map.queryRenderedFeatures(
        [
          [x - 5, y - 5],
          [x + 5, y + 5],
        ],
        { layers },
      );
      const first = hits[0];
      if (first === undefined) return;
      const kind = first.layer.id === TRANSIT_LAYER_TERMINAL_FILL ? 'terminal' : 'route';
      const next = readSelection(first.properties, kind);
      if (next !== null) onSelectRef.current(next);
    };
    const canvas = map.getCanvas();
    const over = (): void => {
      canvas.style.cursor = 'pointer';
    };
    const out = (): void => {
      canvas.style.cursor = '';
    };
    map.on('click', onClick);
    const hoverLayers = [...LINE_LAYERS, TRANSIT_LAYER_TERMINAL_FILL].filter(
      (id) => map.getLayer(id) !== undefined,
    );
    for (const id of hoverLayers) {
      map.on('mouseenter', id, over);
      map.on('mouseleave', id, out);
    }
    return () => {
      map.off('click', onClick);
      for (const id of hoverLayers) {
        map.off('mouseenter', id, over);
        map.off('mouseleave', id, out);
      }
      out();
    };
  }, [active, map, data]);

  return null;
}
