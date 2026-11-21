// Sources and layers of the study area box (scenario-setup-ux R13.2, R13.4, R13.14; 2d-editor
// 18.3, 18.10, 18.13). Pure builders: they return GeoJSON and layer specs, and touch no map.
// Nothing is encoded by color alone: a valid box has a solid outline, an invalid one a dashed
// outline; the Zona Río rectangle is a thin outline with a text label and the outside is dimmed.
import type { LayerSpec } from '../map/map-port';
import { handlePosition } from './hit-test';
import { HANDLES } from './box-interaction';
import type { BoxBounds, BoxDraft } from './box-draft';
export const BOX_SRC = Object.freeze({
  box: 'ed-box',
  handles: 'ed-box-handles',
  fixture: 'ed-box-fixture',
  fixtureDim: 'ed-box-fixture-dim',
  labels: 'ed-box-labels',
} as const);
export const BOX_LAYER = Object.freeze({
  fixtureDim: 'ed-box-fixture-dim',
  fixtureOutline: 'ed-box-fixture-outline',
  fixtureLabel: 'ed-box-fixture-label',
  fill: 'ed-box-fill',
  outlineValid: 'ed-box-outline-valid',
  outlineInvalid: 'ed-box-outline-invalid',
  handles: 'ed-box-handles',
  size: 'ed-box-size',
} as const);
export interface BoxCollection {
  readonly type: 'FeatureCollection';
  readonly features: readonly {
    readonly type: 'Feature';
    readonly id?: string;
    readonly properties: Readonly<Record<string, string | number | boolean>>;
    readonly geometry:
      | { readonly type: 'Point'; readonly coordinates: readonly [number, number] }
      | {
          readonly type: 'Polygon';
          readonly coordinates: readonly (readonly [number, number][])[];
        };
  }[];
}
const EMPTY: BoxCollection = { type: 'FeatureCollection', features: [] };
function ring(b: BoxDraft): [number, number][] {
  return [
    [b.west, b.south],
    [b.east, b.south],
    [b.east, b.north],
    [b.west, b.north],
    [b.west, b.south],
  ];
}
export interface BoxSourceInput {
  readonly box: BoxDraft | null;
  readonly bounds: BoxBounds | null;
  readonly valid: boolean;
  /** "0.58 km² of 4 km² allowed", already translated. */
  readonly sizeText: string;
  /** "Available area (Zona Río)", already translated. */
  readonly fixtureLabel: string;
  /** Handles are drawn only for a user who can prepare (R13.18). */
  readonly showHandles: boolean;
}
export type BoxSourceData = Readonly<Record<(typeof BOX_SRC)[keyof typeof BOX_SRC], BoxCollection>>;
export function boxSourceData(input: BoxSourceInput): BoxSourceData {
  const { box, bounds } = input;
  const fixture: BoxCollection =
    bounds === null
      ? EMPTY
      : {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {},
              geometry: { type: 'Polygon', coordinates: [ring(bounds.fixture)] },
            },
          ],
        };
  // A world-sized rectangle with the Zona Río rectangle cut out dims everything outside it.
  const dim: BoxCollection =
    bounds === null
      ? EMPTY
      : {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [-180, -85],
                    [180, -85],
                    [180, 85],
                    [-180, 85],
                    [-180, -85],
                  ],
                  [...ring(bounds.fixture)].reverse(),
                ],
              },
            },
          ],
        };
  const labels: BoxCollection = {
    type: 'FeatureCollection',
    features: [
      ...(bounds === null
        ? []
        : [
            {
              type: 'Feature' as const,
              id: 'fixture-label',
              properties: { kind: 'fixture', text: input.fixtureLabel },
              geometry: {
                type: 'Point' as const,
                coordinates: [bounds.fixture.west, bounds.fixture.north] as const,
              },
            },
          ]),
      ...(box === null
        ? []
        : [
            {
              type: 'Feature' as const,
              id: 'size-label',
              properties: { kind: 'size', text: input.sizeText },
              geometry: {
                type: 'Point' as const,
                coordinates: [box.east, box.north] as const,
              },
            },
          ]),
    ],
  };
  return {
    [BOX_SRC.box]:
      box === null
        ? EMPTY
        : {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { valid: input.valid },
                geometry: { type: 'Polygon', coordinates: [ring(box)] },
              },
            ],
          },
    [BOX_SRC.handles]:
      box === null || !input.showHandles
        ? EMPTY
        : {
            type: 'FeatureCollection',
            features: HANDLES.map((handle) => ({
              type: 'Feature' as const,
              id: handle,
              properties: { handle },
              geometry: { type: 'Point' as const, coordinates: handlePosition(box, handle) },
            })),
          },
    [BOX_SRC.fixture]: fixture,
    [BOX_SRC.fixtureDim]: dim,
    [BOX_SRC.labels]: labels,
  };
}
export interface BoxLayerPlan {
  readonly spec: LayerSpec;
  readonly placement: 'belowLabels' | 'top';
}
export function boxLayers(): BoxLayerPlan[] {
  return [
    {
      placement: 'belowLabels',
      spec: {
        id: BOX_LAYER.fixtureDim,
        type: 'fill',
        source: BOX_SRC.fixtureDim,
        paint: { 'fill-color': '#0f172a', 'fill-opacity': 0.28 },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: BOX_LAYER.fixtureOutline,
        type: 'line',
        source: BOX_SRC.fixture,
        paint: { 'line-color': '#334155', 'line-width': 1.25 },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: BOX_LAYER.fill,
        type: 'fill',
        source: BOX_SRC.box,
        paint: { 'fill-color': '#2563eb', 'fill-opacity': 0.18 },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: BOX_LAYER.outlineValid,
        type: 'line',
        source: BOX_SRC.box,
        filter: ['==', ['get', 'valid'], true],
        paint: { 'line-color': '#1d4ed8', 'line-width': 3 },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: BOX_LAYER.outlineInvalid,
        type: 'line',
        source: BOX_SRC.box,
        filter: ['==', ['get', 'valid'], false],
        paint: { 'line-color': '#b91c1c', 'line-width': 3, 'line-dasharray': [2, 1.5] },
      },
    },
    {
      placement: 'top',
      spec: {
        id: BOX_LAYER.handles,
        type: 'circle',
        source: BOX_SRC.handles,
        paint: {
          'circle-radius': 6,
          'circle-color': '#ffffff',
          'circle-stroke-color': '#1d4ed8',
          'circle-stroke-width': 2,
        },
      },
    },
    {
      placement: 'top',
      spec: {
        id: BOX_LAYER.fixtureLabel,
        type: 'symbol',
        source: BOX_SRC.labels,
        filter: ['==', ['get', 'kind'], 'fixture'],
        layout: {
          'text-field': ['get', 'text'],
          'text-size': 12,
          'text-anchor': 'top-left',
          'text-offset': [0.4, 0.4],
          'text-allow-overlap': true,
        },
        paint: { 'text-color': '#1e293b', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
      },
    },
    {
      placement: 'top',
      spec: {
        id: BOX_LAYER.size,
        type: 'symbol',
        source: BOX_SRC.labels,
        filter: ['==', ['get', 'kind'], 'size'],
        layout: {
          'text-field': ['get', 'text'],
          'text-size': 13,
          'text-anchor': 'bottom-right',
          'text-offset': [-0.4, -0.4],
          'text-allow-overlap': true,
        },
        paint: { 'text-color': '#1e3a8a', 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
      },
    },
  ];
}
