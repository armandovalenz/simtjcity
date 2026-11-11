// Layer plans for the overlay (design "Map overlay", Requirements 2.6, 6.3, 7.4). Pure.
// Line and fill layers go below the first `symbol` layer of the basemap, so the provider's labels
// stay legible (maplibre-cartography); symbol layers go on top. Nothing is encoded by color alone:
// dotted = context only, dashed + arrow = changed direction, casing width = selected or affected,
// icon shape = signal or stop.
import { IMAGE, LAYER, SRC } from './layer-ids';
import type { LayerSpec } from './map-port';

export type Placement = 'belowLabels' | 'top';

export interface LayerPlan {
  readonly spec: LayerSpec;
  readonly placement: Placement;
}

export interface LayerLabels {
  /** Text drawn along an AI-suggested change: "AI-suggested, not simulated" (17.6). */
  readonly aiSuggested: string;
}

const selected = ['boolean', ['feature-state', 'selected'], false] as const;
const issue = ['boolean', ['feature-state', 'issue'], false] as const;

export function networkLayers(labels: LayerLabels): LayerPlan[] {
  return [
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.edgesContext,
        type: 'line',
        source: SRC.edges,
        filter: ['==', ['get', 'editable'], false],
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': '#6b7280',
          'line-width': 1,
          'line-dasharray': [0.5, 2],
          'line-opacity': 0.8,
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.edges,
        type: 'line',
        source: SRC.edges,
        filter: ['==', ['get', 'editable'], true],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#1f2937',
          'line-width': ['interpolate', ['linear'], ['get', 'laneCount'], 1, 2, 4, 5],
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.edgesSelected,
        type: 'line',
        source: SRC.edges,
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': '#0b5fff',
          'line-width': ['case', selected, 9, 0],
          'line-opacity': ['case', selected, 0.55, 0],
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.edgesIssue,
        type: 'line',
        source: SRC.edges,
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': '#b42318',
          'line-width': ['case', issue, 7, 0],
          'line-gap-width': ['case', issue, 2, 0],
          'line-opacity': ['case', issue, 0.9, 0],
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.changesOutline,
        type: 'line',
        source: SRC.changes,
        filter: ['==', ['get', 'label'], 'user'],
        layout: { 'line-cap': 'butt' },
        paint: { 'line-color': '#7a2e0e', 'line-width': 4, 'line-dasharray': [2, 1.5] },
      },
    },
    {
      placement: 'top',
      spec: {
        id: LAYER.changesArrows,
        type: 'symbol',
        source: SRC.changes,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 60,
          'icon-image': ['case', ['get', 'double'], IMAGE.arrowDouble, IMAGE.arrow],
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.routesLine,
        type: 'line',
        source: SRC.routes,
        layout: { 'line-join': 'round' },
        paint: { 'line-color': '#0f6b3a', 'line-width': 3, 'line-offset': 4 },
      },
    },
    {
      placement: 'top',
      spec: {
        id: LAYER.routesLabel,
        type: 'symbol',
        source: SRC.routes,
        layout: {
          'symbol-placement': 'line',
          'text-field': ['get', 'name'],
          'text-size': 12,
        },
        paint: { 'text-color': '#0f6b3a', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.junctions,
        type: 'circle',
        source: SRC.junctions,
        paint: {
          'circle-radius': 3,
          'circle-color': '#ffffff',
          'circle-stroke-color': '#1f2937',
          'circle-stroke-width': 1.5,
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.junctionsRing,
        type: 'circle',
        source: SRC.junctions,
        paint: {
          'circle-radius': ['case', selected, 12, issue, 10, 0],
          'circle-color': 'rgba(0,0,0,0)',
          'circle-stroke-color': ['case', selected, '#0b5fff', '#b42318'],
          'circle-stroke-width': ['case', selected, 3, issue, 3, 0],
        },
      },
    },
    {
      placement: 'top',
      spec: {
        id: LAYER.signals,
        type: 'symbol',
        source: SRC.junctions,
        filter: ['==', ['get', 'signalized'], true],
        layout: { 'icon-image': IMAGE.signal, 'icon-allow-overlap': true, 'icon-size': 0.9 },
      },
    },
    {
      placement: 'top',
      spec: {
        id: LAYER.stops,
        type: 'symbol',
        source: SRC.stops,
        layout: { 'icon-image': IMAGE.busStop, 'icon-allow-overlap': true },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.previewOutline,
        type: 'line',
        source: SRC.preview,
        paint: { 'line-color': '#5b21b6', 'line-width': 4, 'line-dasharray': [1, 1.5] },
      },
    },
    {
      placement: 'top',
      spec: {
        id: LAYER.previewLabel,
        type: 'symbol',
        source: SRC.preview,
        filter: ['==', ['get', 'label'], 'proposal'],
        layout: {
          'symbol-placement': 'line',
          'text-field': labels.aiSuggested,
          'text-size': 12,
        },
        paint: { 'text-color': '#5b21b6', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
      },
    },
  ];
}

/** The first `symbol` layer of the basemap style, or undefined when it has none. */
export function firstSymbolLayerId(style: {
  layers: ReadonlyArray<{ id: string; type: string }>;
}): string | undefined {
  // The editor's own layers never count: the basemap decides where labels start.
  return style.layers.find((l) => l.type === 'symbol' && !l.id.startsWith('ed-'))?.id;
}
