// Pointer picking for the replay selection (3D and 2D). One click or tap selects the top feature
// under the pointer: a traffic signal first (its head in 3D, its marker in 2D), then an
// intersection, then a road segment. Shift+click adds to the selection. A click on a vehicle is
// left alone: the vehicle pick of the camera controller keeps its behavior, so selecting a road
// never fights following a vehicle. Hover shows a pointer cursor and a subtle highlight, at most
// once per animation frame and never while a button is down (a drag or a pan).
//
// The only Three.js objects in the replay are the vehicles and their pick is the camera's. Signal
// heads, markers, intersections and road segments are MapLibre features, so they are hit with
// `queryRenderedFeatures` over the selection layers (and the scene's head layers in 3D).
import { tolerateRemovedMap } from '../layers/map-removed';
import { HIT_LAYER_IDS, type SelectionLayerHandle } from './selection-layer';
import type { SelectionController } from './selection-controller';
import { pickTop, type SelectionItem, type SelectionKind } from './selection-model';

/** Half the side of the pick box around the pointer, in CSS pixels. */
export const PICK_RADIUS_PIXELS = 5;

type Point = { x: number; y: number };

export interface PickFeature {
  layer: { id: string };
  properties?: Record<string, unknown> | null;
}

export interface PickMap {
  getLayer(id: string): unknown;
  queryRenderedFeatures(
    geometry: [[number, number], [number, number]],
    options: { layers: string[] },
  ): PickFeature[];
  getCanvas(): {
    style: { cursor: string };
    getBoundingClientRect(): { left: number; top: number };
  };
  on(type: 'click' | 'mousemove', fn: (e: PickEvent) => void): unknown;
  on(type: 'mouseout', fn: () => void): unknown;
  on(type: 'boxzoomcancel', fn: (e: BoxZoomEvent) => void): unknown;
  off(type: 'click' | 'mousemove', fn: (e: PickEvent) => void): unknown;
  off(type: 'mouseout', fn: () => void): unknown;
  off(type: 'boxzoomcancel', fn: (e: BoxZoomEvent) => void): unknown;
}

export interface PickEvent {
  point: Point;
  originalEvent?: { shiftKey?: boolean; buttons?: number } | undefined;
}

/**
 * MapLibre's box zoom owns shift+mousedown: a shift+click that does not move never produces a
 * `click`, only `boxzoomcancel` with the mouseup as `originalEvent`. That event is the shift+click.
 */
export interface BoxZoomEvent {
  originalEvent?: { shiftKey?: boolean; button?: number; clientX?: number; clientY?: number };
}

export interface PickingDeps {
  map: PickMap;
  controller: SelectionController;
  layers: Pick<SelectionLayerHandle, 'setHovered'>;
  /** Layers whose features carry a `tlsId` property (the 3D scene's signal heads). */
  headLayerIds?: readonly string[];
  /** True when a vehicle would be picked at this point: the click then belongs to the camera. */
  vehicleAt?: (point: Point) => boolean;
  raf: (fn: () => void) => number;
  caf: (id: number) => void;
}

const KIND_OF_LAYER = new Map<string, SelectionKind>(
  (Object.entries(HIT_LAYER_IDS) as [SelectionKind, string][]).map(([kind, id]) => [id, kind]),
);

/** Items under `point`, topmost first. Only ids the index knows are returned. */
export function itemsAt(d: PickingDeps, point: Point): SelectionItem[] {
  const heads = new Set(d.headLayerIds ?? []);
  const wanted = [...Object.values(HIT_LAYER_IDS), ...heads].filter(
    (id) => d.map.getLayer(id) !== undefined,
  );
  if (wanted.length === 0) return [];
  const r = PICK_RADIUS_PIXELS;
  const features = d.map.queryRenderedFeatures(
    [
      [point.x - r, point.y - r],
      [point.x + r, point.y + r],
    ],
    { layers: wanted },
  );
  const index = d.controller.snapshot().index;
  const out: SelectionItem[] = [];
  for (const f of features) {
    const layerId = f.layer.id;
    if (heads.has(layerId)) {
      const tlsId = f.properties?.['tlsId'];
      if (typeof tlsId === 'string' && index.signals.has(tlsId)) {
        out.push({ kind: 'signal', id: tlsId });
      }
      continue;
    }
    const kind = KIND_OF_LAYER.get(layerId);
    const id = f.properties?.['id'];
    if (kind === undefined || (typeof id !== 'string' && typeof id !== 'number')) continue;
    const text = String(id);
    const known =
      kind === 'edge'
        ? index.edges.has(text)
        : kind === 'junction'
          ? index.junctions.has(text)
          : index.signals.has(text);
    if (known) out.push({ kind, id: text });
  }
  return out;
}

/** Returns the unsubscribe function; it also restores the cursor and clears the hover. */
export function installSelectionPicking(d: PickingDeps): () => void {
  let point: Point | null = null;
  let pending: number | null = null;
  let pointerCursor = false;
  let hovered: SelectionItem | null = null;
  const canvas = d.map.getCanvas();
  const setHover = (item: SelectionItem | null): void => {
    const same =
      item === hovered ||
      (item !== null && hovered !== null && item.kind === hovered.kind && item.id === hovered.id);
    if (!same) {
      hovered = item;
      d.layers.setHovered(item);
    }
    if (item !== null && !pointerCursor) {
      pointerCursor = true;
      canvas.style.cursor = 'pointer';
    } else if (item === null && pointerCursor) {
      pointerCursor = false;
      canvas.style.cursor = '';
    }
  };
  const pickAt = (p: Point, additive: boolean): void => {
    if (d.vehicleAt?.(p) === true) return;
    const item = pickTop(itemsAt(d, p));
    if (item === null) return;
    d.controller.select(item, additive);
  };
  const onClick = (e: PickEvent): void => {
    pickAt(e.point, e.originalEvent?.shiftKey === true);
  };
  const onBoxZoomCancel = (e: BoxZoomEvent): void => {
    const o = e.originalEvent;
    // Esc during a box drag also cancels; only a stationary left shift+click is a pick.
    if (o?.shiftKey !== true || o.button !== 0) return;
    if (typeof o.clientX !== 'number' || typeof o.clientY !== 'number') return;
    const r = canvas.getBoundingClientRect();
    pickAt({ x: o.clientX - r.left, y: o.clientY - r.top }, true);
  };
  const frame = (): void => {
    pending = null;
    if (point === null) return;
    setHover(d.vehicleAt?.(point) === true ? null : pickTop(itemsAt(d, point)));
  };
  const onMove = (e: PickEvent): void => {
    // A pressed button means a drag or a pan: no hover work, and no stale highlight.
    if ((e.originalEvent?.buttons ?? 0) !== 0) {
      point = null;
      setHover(null);
      return;
    }
    point = e.point;
    pending ??= d.raf(frame);
  };
  const onOut = (): void => {
    point = null;
    setHover(null);
  };
  d.map.on('click', onClick);
  d.map.on('boxzoomcancel', onBoxZoomCancel);
  d.map.on('mousemove', onMove);
  d.map.on('mouseout', onOut);
  return () => {
    d.map.off('click', onClick);
    d.map.off('boxzoomcancel', onBoxZoomCancel);
    d.map.off('mousemove', onMove);
    d.map.off('mouseout', onOut);
    if (pending !== null) d.caf(pending);
    pending = null;
    point = null;
    // The map may already be gone when the view unmounts.
    tolerateRemovedMap(() => {
      setHover(null);
    });
  };
}

export interface KeyTarget {
  addEventListener(type: 'keydown', fn: (e: KeyboardEvent) => void): void;
  removeEventListener(type: 'keydown', fn: (e: KeyboardEvent) => void): void;
}

/**
 * Esc clears the selection. It stops the event only when it cleared something, so with nothing
 * selected Esc still reaches the camera (it ends a vehicle follow). Returns the unsubscribe.
 */
export function installEscapeClear(target: KeyTarget, controller: SelectionController): () => void {
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    const ids = controller.snapshot().ids;
    if (ids.edges.length + ids.junctions.length + ids.signals.length === 0) return;
    controller.clear();
    e.stopPropagation();
  };
  target.addEventListener('keydown', onKey);
  return () => {
    target.removeEventListener('keydown', onKey);
  };
}
