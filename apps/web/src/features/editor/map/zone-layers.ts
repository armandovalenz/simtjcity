// Layer plans of the places, gateways, drawing and desire lines (scenario-setup-ux R9, 2d-editor
// Requirements 19.5 to 19.7, 23). Pure. Shape carries the meaning, not color: solid outline for a
// place inside the study area, dashed outline and hatching for one outside, icon shape for how cars
// use a gateway road, line width for volume, a dashed line for cars passing through. The gateway
// layer has no `text-field`: a gateway marker never draws text (R9.1, R9.10).
import { IMAGE } from './layer-ids';
import type { LayerPlan } from './layers';

export const ZONE_SRC = Object.freeze({
  zones: 'ed-zones',
  badges: 'ed-zone-badges',
  gateways: 'ed-gateways',
  drawing: 'ed-zone-drawing',
  desire: 'ed-desire',
} as const);

export const ZONE_LAYER = Object.freeze({
  fill: 'ed-zones-fill',
  hatch: 'ed-zones-hatch',
  outline: 'ed-zones-outline',
  outlineDashed: 'ed-zones-outline-dashed',
  badge: 'ed-zone-badge',
  gateways: 'ed-gateways',
  gatewayRing: 'ed-gateways-ring',
  drawingLine: 'ed-zone-drawing-line',
  drawingCorners: 'ed-zone-drawing-corners',
  desireSolid: 'ed-desire-solid',
  desireDashed: 'ed-desire-dashed',
  desireArrows: 'ed-desire-arrows',
} as const);

/** Which Map_Focus layer each of the layers above belongs to, for dimming (R9.5). */
export const ZONE_LAYER_GROUP: Readonly<
  Record<(typeof ZONE_LAYER)[keyof typeof ZONE_LAYER], 'zones' | 'gateways' | 'desireLines'>
> = Object.freeze({
  [ZONE_LAYER.fill]: 'zones',
  [ZONE_LAYER.hatch]: 'zones',
  [ZONE_LAYER.outline]: 'zones',
  [ZONE_LAYER.outlineDashed]: 'zones',
  [ZONE_LAYER.badge]: 'zones',
  [ZONE_LAYER.drawingLine]: 'zones',
  [ZONE_LAYER.drawingCorners]: 'zones',
  [ZONE_LAYER.gateways]: 'gateways',
  [ZONE_LAYER.gatewayRing]: 'gateways',
  [ZONE_LAYER.desireSolid]: 'desireLines',
  [ZONE_LAYER.desireDashed]: 'desireLines',
  [ZONE_LAYER.desireArrows]: 'desireLines',
});

const selected = ['boolean', ['get', 'selected'], false] as const;

export function zoneLayers(): LayerPlan[] {
  return [
    {
      placement: 'belowLabels',
      spec: {
        id: ZONE_LAYER.fill,
        type: 'fill',
        source: ZONE_SRC.zones,
        paint: { 'fill-color': '#0b5fff', 'fill-opacity': 0.08 },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: ZONE_LAYER.hatch,
        type: 'fill',
        source: ZONE_SRC.zones,
        filter: ['==', ['get', 'kind'], 'SURROUNDING'],
        paint: { 'fill-pattern': IMAGE.hatch, 'fill-opacity': 0.35 },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: ZONE_LAYER.outline,
        type: 'line',
        source: ZONE_SRC.zones,
        filter: ['==', ['get', 'kind'], 'INTERNAL'],
        paint: { 'line-color': '#0b3d91', 'line-width': ['case', selected, 4, 2] },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: ZONE_LAYER.outlineDashed,
        type: 'line',
        source: ZONE_SRC.zones,
        filter: ['==', ['get', 'kind'], 'SURROUNDING'],
        paint: {
          'line-color': '#0b3d91',
          'line-width': ['case', selected, 4, 2],
          'line-dasharray': [3, 2],
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: ZONE_LAYER.drawingLine,
        type: 'line',
        source: ZONE_SRC.drawing,
        filter: ['==', ['get', 'kind'], 'outline'],
        paint: { 'line-color': '#7a2e0e', 'line-width': 3, 'line-dasharray': [1, 1.5] },
      },
    },
    {
      placement: 'top',
      spec: {
        id: ZONE_LAYER.drawingCorners,
        type: 'circle',
        source: ZONE_SRC.drawing,
        filter: ['==', ['get', 'kind'], 'corner'],
        paint: {
          'circle-radius': 5,
          'circle-color': '#ffffff',
          'circle-stroke-color': '#7a2e0e',
          'circle-stroke-width': 2,
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: ZONE_LAYER.desireSolid,
        type: 'line',
        source: ZONE_SRC.desire,
        filter: ['==', ['get', 'through'], false],
        layout: { 'line-cap': 'butt' },
        paint: {
          'line-color': '#5b21b6',
          'line-width': ['get', 'widthPx'],
          'line-opacity': ['case', selected, 1, 0.7],
        },
      },
    },
    {
      placement: 'belowLabels',
      spec: {
        id: ZONE_LAYER.desireDashed,
        type: 'line',
        source: ZONE_SRC.desire,
        filter: ['==', ['get', 'through'], true],
        paint: {
          'line-color': '#5b21b6',
          'line-width': ['get', 'widthPx'],
          'line-dasharray': [2, 1.5],
          'line-opacity': ['case', selected, 1, 0.7],
        },
      },
    },
    {
      placement: 'top',
      spec: {
        id: ZONE_LAYER.desireArrows,
        type: 'symbol',
        source: ZONE_SRC.desire,
        layout: {
          'symbol-placement': 'line-center',
          'icon-image': IMAGE.arrow,
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
        },
      },
    },
    {
      placement: 'top',
      spec: {
        id: ZONE_LAYER.gatewayRing,
        type: 'circle',
        source: ZONE_SRC.gateways,
        paint: {
          'circle-radius': ['case', selected, 14, 0],
          'circle-color': 'rgba(0,0,0,0)',
          'circle-stroke-color': '#0b5fff',
          'circle-stroke-width': ['case', selected, 3, 0],
        },
      },
    },
    {
      placement: 'top',
      spec: {
        id: ZONE_LAYER.gateways,
        type: 'symbol',
        source: ZONE_SRC.gateways,
        // Icons only: no `text-field`, so a gateway marker never draws text.
        layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-size': 0.9 },
      },
    },
    {
      placement: 'top',
      spec: {
        id: ZONE_LAYER.badge,
        type: 'symbol',
        source: ZONE_SRC.badges,
        layout: {
          'text-field': ['get', 'text'],
          'text-size': 12,
          'text-allow-overlap': false,
          'text-anchor': 'center',
        },
        paint: { 'text-color': '#0b3d91', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
      },
    },
  ];
}
