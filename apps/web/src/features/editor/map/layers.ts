// Layer plans for the overlay (design "Map overlay", Requirements 2.6, 6.3, 7.4). Pure.
// Line and fill layers go below the first `symbol` layer of the basemap, so the provider's labels
// stay legible (maplibre-cartography); symbol layers go on top. Nothing is encoded by color alone:
// dotted = context only, dashed + arrow = changed direction, casing width = selected or affected,
// icon shape = signal or stop.
import { AUX_LAYER, AUX_SRC, IMAGE, LAYER, SRC } from './layer-ids';
import {
  LANE_DETAIL_ZOOM,
  LANE_FILL_COLOR,
  LANE_MIN_ZOOM,
  laneWidthExpression,
} from './lane-style';
import type { LayerSpec } from './map-port';
import { MAP_COLOR } from './palette';

export type Placement = 'belowLabels' | 'top';

export interface LayerPlan {
  readonly spec: LayerSpec;
  readonly placement: Placement;
}

export interface LayerLabels {
  /** Text drawn along an AI-suggested change: "AI-suggested, not simulated" (17.6). */
  readonly aiSuggested: string;
  /** Text along a bus-only lane: "Bus". */
  readonly busLane?: string;
}

export interface NetworkLayerOptions {
  /** The network has a `NetworkGeometry`: lanes replace the one-line edges from `LANE_MIN_ZOOM`. */
  readonly geometry?: { readonly latitude: number } | null;
}

const selected = ['boolean', ['feature-state', 'selected'], false] as const;
const hover = ['boolean', ['feature-state', 'hover'], false] as const;
const keepJunction = [
  'any',
  ['boolean', ['get', 'signalized'], false],
  ['boolean', ['feature-state', 'selected'], false],
] as const;
const issue = ['boolean', ['feature-state', 'issue'], false] as const;
const helper = ['boolean', ['feature-state', 'helper'], false] as const;

// Selection halo, the 2D counterpart of the 3D playback ring under a selected car
// (`@simtj/playback` selection-ring.ts): a white halo with a blue `--primary` ring at opacity 0.8,
// and a fainter, thinner ring at opacity 0.4 on hover.
const RING_OPACITY = 0.8;
const HOVER_RING_OPACITY = 0.4;
const HALO_OPACITY = 0.9;
const RING_OPACITY_EXPR = ['case', selected, RING_OPACITY, hover, HOVER_RING_OPACITY, 0] as const;
const HALO_OPACITY_EXPR = ['case', selected, HALO_OPACITY, hover, 0.6, 0] as const;

export function networkLayers(labels: LayerLabels, options: NetworkLayerOptions = {}): LayerPlan[] {
  const geometry = options.geometry ?? null;
  // With lanes on the map the one-line edges only serve the low zooms.
  const lowZoomOnly = geometry === null ? {} : { maxzoom: LANE_MIN_ZOOM };
  // One line per edge; with SUMO lanes the width is proportional to the lane count.
  const edgeWidth =
    geometry === null
      ? ['interpolate', ['linear'], ['get', 'laneCount'], 1, 2, 4, 5]
      : ['*', ['get', 'laneCount'], 1.5];
  const plans: LayerPlan[] = [
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.edgesContext,
        type: 'line',
        source: SRC.edges,
        ...lowZoomOnly,
        filter: ['==', ['get', 'editable'], false],
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': MAP_COLOR.context,
          'line-width': 1,
          'line-dasharray': [0.5, 2],
          'line-opacity': 0.8,
        },
      },
    },
    {
      // White halo under the selected or hovered edge, so the blue ring reads on any basemap.
      placement: 'belowLabels',
      spec: {
        id: LAYER.edgesHalo,
        type: 'line',
        source: SRC.edges,
        ...lowZoomOnly,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': MAP_COLOR.halo,
          'line-width': ['case', selected, ['+', edgeWidth, 14], hover, ['+', edgeWidth, 10], 0],
          'line-opacity': HALO_OPACITY_EXPR,
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.edges,
        type: 'line',
        source: SRC.edges,
        ...lowZoomOnly,
        filter: ['==', ['get', 'editable'], true],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': MAP_COLOR.asphalt,
          'line-width': edgeWidth,
        },
      },
    },
    {
      // Blue ring on both sides of the edge (line-gap-width keeps the road itself visible).
      placement: 'belowLabels',
      spec: {
        id: LAYER.edgesSelected,
        type: 'line',
        source: SRC.edges,
        ...lowZoomOnly,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': MAP_COLOR.selected,
          'line-width': ['case', selected, 3, hover, 2, 0],
          'line-gap-width': ['case', ['any', selected, hover], ['+', edgeWidth, 4], 0],
          'line-opacity': RING_OPACITY_EXPR,
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.edgesIssue,
        type: 'line',
        source: SRC.edges,
        ...lowZoomOnly,
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': MAP_COLOR.issue,
          'line-width': ['case', issue, 7, 0],
          'line-gap-width': ['case', issue, 2, 0],
          'line-opacity': ['case', issue, 0.9, 0],
        },
      },
    },
    ...geometryLayers(geometry, labels),
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.changesOutline,
        type: 'line',
        source: SRC.changes,
        filter: ['==', ['get', 'label'], 'user'],
        layout: { 'line-cap': 'butt' },
        paint: { 'line-color': MAP_COLOR.change, 'line-width': 4, 'line-dasharray': [2, 1.5] },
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
        paint: { 'line-color': MAP_COLOR.route, 'line-width': 3, 'line-offset': 4 },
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
        paint: {
          'text-color': MAP_COLOR.route,
          'text-halo-color': MAP_COLOR.textHalo,
          'text-halo-width': 1.5,
        },
      },
    },
    // AI Helper highlight (view only). Not color-only: a wide dark casing, a dashed light core and
    // a bold label, all driven by the `helper` feature state of the route.
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.routesHelperCasing,
        type: 'line',
        source: SRC.routes,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': MAP_COLOR.ink,
          'line-width': 11,
          'line-offset': 4,
          'line-opacity': ['case', helper, 0.9, 0],
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.routesHelperLine,
        type: 'line',
        source: SRC.routes,
        layout: { 'line-join': 'round' },
        paint: {
          'line-color': MAP_COLOR.textHalo,
          'line-width': 5,
          'line-offset': 4,
          'line-dasharray': [2, 1],
          'line-opacity': ['case', helper, 1, 0],
        },
      },
    },
    {
      placement: 'top',
      spec: {
        id: LAYER.routesHelperLabel,
        type: 'symbol',
        source: SRC.routes,
        layout: {
          'symbol-placement': 'line',
          'text-field': ['get', 'name'],
          'text-size': 15,
          'text-offset': [0, -1.2],
        },
        paint: {
          'text-color': MAP_COLOR.ink,
          'text-halo-color': MAP_COLOR.textHalo,
          'text-halo-width': 3,
          'text-opacity': ['case', helper, 1, 0],
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.junctions,
        type: 'circle',
        source: SRC.junctions,
        paint: {
          // Plain junctions are hidden at normal zoom; signalized and selected ones stay.
          'circle-radius':
            geometry === null
              ? ['step', ['zoom'], ['case', keepJunction, 3, 0], 17, ['case', keepJunction, 3, 2]]
              : ['case', keepJunction, 3, 0],
          'circle-color': MAP_COLOR.textHalo,
          'circle-stroke-color': MAP_COLOR.casing,
          'circle-stroke-width':
            geometry === null
              ? [
                  'step',
                  ['zoom'],
                  ['case', keepJunction, 1.5, 0],
                  17,
                  ['case', keepJunction, 1.5, 1],
                ]
              : ['case', keepJunction, 1.5, 0],
        },
      },
    },
    {
      // White halo band under the junction ring.
      placement: 'belowLabels',
      spec: {
        id: LAYER.junctionsHalo,
        type: 'circle',
        source: SRC.junctions,
        paint: {
          'circle-radius': ['case', selected, 12, hover, 11, 0],
          'circle-color': MAP_COLOR.halo,
          'circle-opacity': 0,
          'circle-stroke-color': MAP_COLOR.halo,
          'circle-stroke-width': ['case', selected, 8, hover, 6, 0],
          'circle-stroke-opacity': HALO_OPACITY_EXPR,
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
          'circle-radius': ['case', selected, 12, issue, 10, hover, 11, 0],
          'circle-color': MAP_COLOR.selected,
          'circle-opacity': 0,
          'circle-stroke-color': [
            'case',
            selected,
            MAP_COLOR.selected,
            issue,
            MAP_COLOR.issue,
            MAP_COLOR.selected,
          ],
          'circle-stroke-width': ['case', selected, 3, issue, 3, hover, 2, 0],
          'circle-stroke-opacity': [
            'case',
            selected,
            RING_OPACITY,
            issue,
            1,
            hover,
            HOVER_RING_OPACITY,
            0,
          ],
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
      // A signal added or removed in this draft (or in a proposal preview): a ring in the change
      // color, a "+" or "\u2212" so the kind reads without color, and the proposal color for a
      // candidate operation.
      placement: 'belowLabels',
      spec: {
        id: LAYER.signalChangesRing,
        type: 'circle',
        source: SRC.signalChanges,
        paint: {
          'circle-radius': 13,
          'circle-color': MAP_COLOR.textHalo,
          'circle-opacity': [
            'case',
            ['in', ['get', 'change'], ['literal', ['added', 'reset']]],
            0.35,
            0.85,
          ],
          'circle-stroke-color': [
            'case',
            ['==', ['get', 'label'], 'proposal'],
            MAP_COLOR.preview,
            MAP_COLOR.change,
          ],
          'circle-stroke-width': 3,
        },
      },
    },
    {
      placement: 'top',
      spec: {
        id: LAYER.signalChangesMark,
        type: 'symbol',
        source: SRC.signalChanges,
        layout: {
          'text-field': ['get', 'mark'],
          'text-size': 18,
          'text-allow-overlap': true,
          'text-offset': [1.3, -1.1],
        },
        paint: {
          'text-color': [
            'case',
            ['==', ['get', 'label'], 'proposal'],
            MAP_COLOR.preview,
            MAP_COLOR.change,
          ],
          'text-halo-color': MAP_COLOR.textHalo,
          'text-halo-width': 1.5,
        },
      },
    },
    {
      // A selected or hovered stop: white disc with the blue ring, drawn under the stop icon.
      placement: 'belowLabels',
      spec: {
        id: LAYER.stopsHalo,
        type: 'circle',
        source: SRC.stops,
        paint: {
          'circle-radius': ['case', selected, 15, hover, 14, 0],
          'circle-color': MAP_COLOR.halo,
          'circle-opacity': HALO_OPACITY_EXPR,
          'circle-stroke-color': MAP_COLOR.selected,
          'circle-stroke-width': ['case', selected, 3, hover, 2, 0],
          'circle-stroke-opacity': RING_OPACITY_EXPR,
        },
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
        paint: { 'line-color': MAP_COLOR.preview, 'line-width': 4, 'line-dasharray': [1, 1.5] },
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
        paint: {
          'text-color': MAP_COLOR.preview,
          'text-halo-color': MAP_COLOR.textHalo,
          'text-halo-width': 1.5,
        },
      },
    },
  ];
  return plans;
}

/** The first `symbol` layer of the basemap style, or undefined when it has none. */
export function firstSymbolLayerId(style: {
  layers: ReadonlyArray<{ id: string; type: string }>;
}): string | undefined {
  // The editor's own layers never count: the basemap decides where labels start.
  return style.layers.find((l) => l.type === 'symbol' && !l.id.startsWith('ed-'))?.id;
}

const HALO = { 'text-halo-color': MAP_COLOR.textHalo, 'text-halo-width': 1.2 } as const;

/**
 * Zone_Layer (19.5 to 19.8, 21.5): internal zones solid, surrounding zones dashed with a hatch, so
 * the kind reads without color. Gateway diamonds and the ▶/◀ input markers are icons without text
 * (scenario-setup-ux R9.1, R9.2): one label per zone carries its name and its entrance and exit
 * counts, and a popover (hover or focus) names the street, the state and the zone.
 */
export function zoneLayers(): LayerPlan[] {
  const isPolygon = ['==', ['geometry-type'], 'Polygon'];
  return [
    {
      placement: 'belowLabels',
      spec: {
        id: AUX_LAYER.zonesHatch,
        type: 'fill',
        source: AUX_SRC.zones,
        filter: ['all', isPolygon, ['==', ['get', 'kind'], 'SURROUNDING']],
        paint: { 'fill-pattern': IMAGE.hatch, 'fill-opacity': 0.6 },
      },
    },
    {
      // White halo along the selected zone boundary, under the outline and the blue ring.
      placement: 'belowLabels',
      spec: {
        id: AUX_LAYER.zonesHalo,
        type: 'line',
        source: AUX_SRC.zones,
        layout: { 'line-join': 'round' },
        paint: {
          'line-color': MAP_COLOR.halo,
          'line-width': ['case', selected, 12, 0],
          'line-opacity': ['case', selected, HALO_OPACITY, 0],
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: AUX_LAYER.zonesInternalOutline,
        type: 'line',
        source: AUX_SRC.zones,
        filter: ['==', ['get', 'kind'], 'INTERNAL'],
        paint: { 'line-color': MAP_COLOR.zone, 'line-width': 2 },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: AUX_LAYER.zonesSurroundingOutline,
        type: 'line',
        source: AUX_SRC.zones,
        filter: ['==', ['get', 'kind'], 'SURROUNDING'],
        paint: { 'line-color': MAP_COLOR.change, 'line-width': 2, 'line-dasharray': [3, 2] },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: AUX_LAYER.zonesSelected,
        type: 'line',
        source: AUX_SRC.zones,
        layout: { 'line-join': 'round' },
        paint: {
          'line-color': MAP_COLOR.selected,
          'line-width': ['case', selected, 4, 0],
          'line-opacity': ['case', selected, RING_OPACITY, 0],
        },
      },
    },
    {
      placement: 'top',
      spec: {
        id: AUX_LAYER.zonesLabel,
        type: 'symbol',
        source: AUX_SRC.zones,
        filter: ['==', ['get', 'labeled'], true],
        layout: { 'text-field': ['get', 'text'], 'text-size': 13 },
        paint: { 'text-color': MAP_COLOR.ink, ...HALO },
      },
    },
    {
      placement: 'top',
      spec: {
        id: AUX_LAYER.gatewayDiamond,
        type: 'symbol',
        source: AUX_SRC.gateways,
        filter: ['==', ['get', 'kind'], 'gateway'],
        layout: { 'icon-image': IMAGE.diamond, 'icon-allow-overlap': true },
      },
    },
    {
      placement: 'top',
      spec: {
        id: AUX_LAYER.trafficInput,
        type: 'symbol',
        source: AUX_SRC.gateways,
        filter: ['==', ['get', 'kind'], 'input'],
        layout: {
          'icon-image': ['case', ['==', ['get', 'direction'], 'SOURCE'], IMAGE.forward, IMAGE.back],
          'icon-allow-overlap': true,
          'icon-offset': [
            'case',
            ['==', ['get', 'slot'], 0],
            ['literal', [16, -12]],
            ['literal', [16, 12]],
          ],
        },
      },
    },
  ];
}

/**
 * Desire lines (23.2 to 23.4): width from `widthPx`, offset to the right of travel by half the width
 * so the two lines of a zone pair separate, dashed for through traffic, an arrowhead at the
 * destination.
 */
export function desireLineLayers(): LayerPlan[] {
  const isLine = ['==', ['get', 'kind'], 'line'];
  const width = ['get', 'widthPx'];
  const offset = ['+', 2, ['*', 0.5, ['get', 'widthPx']]];
  return [
    // Selection halo under the line: white band, then the blue ring, then the line itself.
    {
      placement: 'belowLabels',
      spec: {
        id: AUX_LAYER.desireHalo,
        type: 'line',
        source: AUX_SRC.desire,
        filter: isLine,
        layout: { 'line-cap': 'butt' },
        paint: {
          'line-color': MAP_COLOR.halo,
          'line-width': ['case', selected, ['+', 12, width], 0],
          'line-offset': offset,
          'line-opacity': ['case', selected, HALO_OPACITY, 0],
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: AUX_LAYER.desireSelected,
        type: 'line',
        source: AUX_SRC.desire,
        filter: isLine,
        layout: { 'line-cap': 'butt' },
        paint: {
          'line-color': MAP_COLOR.selected,
          'line-width': ['case', selected, ['+', 6, width], 0],
          'line-offset': offset,
          'line-opacity': ['case', selected, RING_OPACITY, 0],
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: AUX_LAYER.desireSolid,
        type: 'line',
        source: AUX_SRC.desire,
        filter: ['all', isLine, ['==', ['get', 'through'], false]],
        layout: { 'line-cap': 'butt' },
        paint: {
          'line-color': MAP_COLOR.preview,
          'line-width': width,
          'line-offset': offset,
          'line-opacity': 0.8,
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: AUX_LAYER.desireDashed,
        type: 'line',
        source: AUX_SRC.desire,
        filter: ['all', isLine, ['==', ['get', 'through'], true]],
        layout: { 'line-cap': 'butt' },
        paint: {
          'line-color': MAP_COLOR.preview,
          'line-width': width,
          'line-offset': offset,
          'line-opacity': 0.8,
          'line-dasharray': [2, 1.5],
        },
      },
    },
    {
      placement: 'top',
      spec: {
        id: AUX_LAYER.desireArrow,
        type: 'symbol',
        source: AUX_SRC.desire,
        filter: ['==', ['get', 'kind'], 'arrow'],
        layout: {
          'icon-image': IMAGE.arrow,
          'icon-rotate': ['-', ['get', 'bearing'], 90],
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
        },
      },
    },
  ];
}

export interface BoxLabels {
  /** "Zona Río curated area" (18.3). */
  readonly fixture: string;
}

/** Study area box (18.3, 18.10 to 18.13): the dim outside the fixture, its outline, the draft. */
export function boxLayers(labels: BoxLabels): LayerPlan[] {
  return [
    {
      placement: 'belowLabels',
      spec: {
        id: AUX_LAYER.fixtureDim,
        type: 'fill',
        source: AUX_SRC.box,
        filter: ['==', ['get', 'kind'], 'mask'],
        paint: { 'fill-color': MAP_COLOR.ink, 'fill-opacity': 0.3 },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: AUX_LAYER.fixtureOutline,
        type: 'line',
        source: AUX_SRC.box,
        filter: ['==', ['get', 'kind'], 'fixture'],
        paint: { 'line-color': MAP_COLOR.ink, 'line-width': 1.25 },
      },
    },
    {
      placement: 'top',
      spec: {
        id: AUX_LAYER.fixtureLabel,
        type: 'symbol',
        source: AUX_SRC.box,
        filter: ['==', ['get', 'kind'], 'fixture'],
        layout: { 'symbol-placement': 'line', 'text-field': labels.fixture, 'text-size': 12 },
        paint: { 'text-color': MAP_COLOR.ink, ...HALO },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: AUX_LAYER.boxFill,
        type: 'fill',
        source: AUX_SRC.box,
        filter: ['==', ['get', 'kind'], 'boxFill'],
        paint: {
          'fill-color': [
            'case',
            ['==', ['get', 'valid'], true],
            MAP_COLOR.selected,
            MAP_COLOR.issue,
          ],
          'fill-opacity': 0.18,
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: AUX_LAYER.boxValid,
        type: 'line',
        source: AUX_SRC.box,
        filter: ['all', ['==', ['get', 'kind'], 'box'], ['==', ['get', 'valid'], true]],
        paint: { 'line-color': MAP_COLOR.selected, 'line-width': 3 },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: AUX_LAYER.boxInvalid,
        type: 'line',
        source: AUX_SRC.box,
        filter: ['all', ['==', ['get', 'kind'], 'box'], ['==', ['get', 'valid'], false]],
        paint: { 'line-color': MAP_COLOR.issue, 'line-width': 3, 'line-dasharray': [2, 1.5] },
      },
    },
    {
      placement: 'top',
      spec: {
        id: AUX_LAYER.boxHandles,
        type: 'circle',
        source: AUX_SRC.box,
        filter: ['==', ['get', 'kind'], 'handle'],
        paint: {
          'circle-radius': 6,
          'circle-color': '#ffffff',
          'circle-stroke-color': MAP_COLOR.ink,
          'circle-stroke-width': 2,
        },
      },
    },
    {
      placement: 'top',
      spec: {
        id: AUX_LAYER.boxSize,
        type: 'symbol',
        source: AUX_SRC.box,
        filter: ['==', ['get', 'kind'], 'size'],
        layout: {
          'text-field': ['get', 'text'],
          'text-size': 13,
          'text-anchor': 'bottom-right',
          'text-offset': [-0.4, -0.4],
          'text-allow-overlap': true,
        },
        paint: { 'text-color': MAP_COLOR.ink, ...HALO },
      },
    },
  ];
}

/** Draggable vertex handles of the selected zone (20.5): circles with a dark ring, readable on any basemap. */
export function zoneVertexLayers(): LayerPlan[] {
  return [
    {
      placement: 'top',
      spec: {
        id: AUX_LAYER.zoneVertices,
        type: 'circle',
        source: AUX_SRC.zoneVertices,
        paint: {
          'circle-radius': 6,
          'circle-color': MAP_COLOR.textHalo,
          'circle-stroke-color': MAP_COLOR.selected,
          'circle-stroke-width': 2,
        },
      },
    },
  ];
}

const GLOW_COLOR = [
  'case',
  selected,
  MAP_COLOR.selected,
  issue,
  MAP_COLOR.issue,
  MAP_COLOR.selected,
] as const;
// A white halo under the blue glow keeps selection and hover readable on dark asphalt.
const CASING_COLOR = ['case', ['any', selected, hover], MAP_COLOR.halo, MAP_COLOR.casing] as const;
const glowOn = ['any', selected, issue, hover] as const;
const SHOWN_CLASS = ['in', ['get', 'laneClass'], ['literal', ['vehicle', 'bus']]] as const;
const AUX_CLASS = ['in', ['get', 'laneClass'], ['literal', ['closed', 'nonVehicle']]] as const;

/**
 * The network as SUMO understands it (Requirement 26), from `LANE_MIN_ZOOM` up: junction polygons,
 * every lane at its real width, the internal connection lanes so a junction reads as continuous,
 * lane separators, direction arrows, traffic-light controlled connections dashed, and bus-only
 * lanes in their own color with the text "Bus". Closed and non-vehicle lanes sit in separate
 * layers that start hidden. Nothing is encoded by color alone.
 */
function geometryLayers(
  geometry: { readonly latitude: number } | null,
  labels: LayerLabels,
): LayerPlan[] {
  const lat = geometry?.latitude ?? 32.5;
  const lanePx = laneWidthExpression(lat);
  const casingPx = laneWidthExpression(lat, { extraPx: 2 });
  const glowPx = laneWidthExpression(lat, { extraPx: 8, when: glowOn });
  const base = { minzoom: LANE_MIN_ZOOM } as const;
  const butt = { 'line-cap': 'butt', 'line-join': 'round' } as const;
  const hidden = { visibility: 'none' } as const;
  const dim = ['case', ['==', ['get', 'editable'], false], 0.6, 1] as const;
  const auxPaint = {
    'line-color': MAP_COLOR.auxLane,
    'line-width': lanePx,
    'line-opacity': 0.55,
    'line-dasharray': [1, 1.5],
  } as const;
  const glow = (id: string, source: string, width: unknown, filter?: unknown): LayerPlan => ({
    placement: 'belowLabels',
    spec: {
      id,
      type: 'line',
      source,
      ...base,
      ...(filter === undefined ? {} : { filter }),
      layout: butt,
      paint: {
        'line-color': GLOW_COLOR,
        'line-width': width,
        'line-opacity': ['case', ['any', selected, issue], 0.7, hover, 0.35, 0],
      },
    },
  });
  return [
    glow(LAYER.junctionShapesGlow, SRC.junctionShapes, ['case', glowOn, 6, 0]),
    glow(LAYER.lanesGlow, SRC.lanes, glowPx, SHOWN_CLASS),
    glow(LAYER.connectionsGlow, SRC.connections, glowPx, SHOWN_CLASS),
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.lanesCasing,
        type: 'line',
        source: SRC.lanes,
        ...base,
        filter: SHOWN_CLASS,
        layout: butt,
        paint: { 'line-color': CASING_COLOR, 'line-width': casingPx, 'line-opacity': dim },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.connectionsCasing,
        type: 'line',
        source: SRC.connections,
        ...base,
        filter: SHOWN_CLASS,
        layout: butt,
        paint: { 'line-color': CASING_COLOR, 'line-width': casingPx },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.junctionShapesFill,
        type: 'fill',
        source: SRC.junctionShapes,
        ...base,
        paint: { 'fill-color': MAP_COLOR.laneFill, 'fill-opacity': 1 },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.lanesFill,
        type: 'line',
        source: SRC.lanes,
        ...base,
        filter: SHOWN_CLASS,
        layout: butt,
        paint: { 'line-color': LANE_FILL_COLOR, 'line-width': lanePx, 'line-opacity': dim },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.connectionsFill,
        type: 'line',
        source: SRC.connections,
        ...base,
        filter: SHOWN_CLASS,
        layout: butt,
        paint: { 'line-color': LANE_FILL_COLOR, 'line-width': lanePx },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.lanesAux,
        type: 'line',
        source: SRC.lanes,
        ...base,
        filter: AUX_CLASS,
        layout: { ...butt, ...hidden },
        paint: auxPaint,
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.connectionsAux,
        type: 'line',
        source: SRC.connections,
        ...base,
        filter: AUX_CLASS,
        layout: { ...butt, ...hidden },
        paint: auxPaint,
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.laneSeparators,
        type: 'line',
        source: SRC.lanes,
        minzoom: LANE_DETAIL_ZOOM,
        filter: ['all', SHOWN_CLASS, ['>', ['get', 'index'], 0]],
        layout: { 'line-cap': 'butt' },
        paint: {
          'line-color': MAP_COLOR.marking,
          'line-width': 1,
          'line-dasharray': [4, 4],
          'line-offset': laneWidthExpression(lat, { factor: -0.5 }),
          'line-opacity': 0.8,
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: LAYER.connectionsTls,
        type: 'line',
        source: SRC.connections,
        ...base,
        filter: ['==', ['get', 'tls'], true],
        layout: butt,
        paint: { 'line-color': MAP_COLOR.tls, 'line-width': 2, 'line-dasharray': [1, 1.5] },
      },
    },
    {
      placement: 'top',
      spec: {
        id: LAYER.laneArrows,
        type: 'symbol',
        source: SRC.lanes,
        minzoom: LANE_DETAIL_ZOOM,
        filter: SHOWN_CLASS,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 90,
          'icon-image': IMAGE.laneArrow,
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-size': 0.6,
        },
      },
    },
    {
      placement: 'top',
      spec: {
        id: LAYER.laneBusLabel,
        type: 'symbol',
        source: SRC.lanes,
        minzoom: LANE_DETAIL_ZOOM,
        filter: ['==', ['get', 'laneClass'], 'bus'],
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 220,
          'text-field': labels.busLane ?? 'Bus',
          'text-size': 11,
        },
        paint: {
          'text-color': MAP_COLOR.marking,
          'text-halo-color': MAP_COLOR.busLane,
          'text-halo-width': 1.5,
        },
      },
    },
  ];
}
