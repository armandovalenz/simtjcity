// The map side of the replay selection, for the 3D and the 2D replay: builds the selection index
// from the roads artifact and the signals of the network geometry, mounts the selection layers,
// installs picking (click, shift+click, hover) and Esc, keeps feature state equal to the
// controller's selection, and publishes the camera focus (throttled). It owns no selection state;
// the controller does. A cleanup removes everything this hook added to the map.
import { useEffect, useMemo, useState, type RefObject } from 'react';
import type { MlMap } from '../../../shared/map/maplibre';
import type { SignalRef } from '../scene/geometry-protocol';
import type { RoadsIndex } from '../session/roads';
import { startFocusPublisher } from './focus-publisher';
import type { SelectionController } from './selection-controller';
import { buildSelectionIndex } from './selection-index';
import {
  mountSelectionLayers,
  selectionAnchor,
  type SelectionLayerHandle,
} from './selection-layer';
import { installEscapeClear, installSelectionPicking } from './selection-picking';

export interface SelectionBindingInput {
  controller: SelectionController;
  map: MlMap | null;
  ready: boolean;
  roads: RoadsIndex | null;
  /** The signals of the network geometry; `[]` while it loads or when it has none. */
  signals: readonly SignalRef[];
  /** Layer ids of the scene's signal heads (3D only). */
  headLayerIds?: readonly string[];
  /** True when a vehicle would be picked at the point (3D only). */
  vehicleAt?: RefObject<((point: { x: number; y: number }) => boolean) | null>;
  /** Element that receives Esc; the map's canvas container when omitted. */
  keyTarget?: RefObject<HTMLElement | null>;
  /** The layer to insert below, evaluated at mount. */
  beforeId?: (map: MlMap) => string | undefined;
  raf: (fn: () => void) => number;
  caf: (id: number) => void;
  nowMs: () => number;
  /** Test seam; defaults to `setTimeout`. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export function useSelectionBinding(input: SelectionBindingInput): void {
  const { controller, map, ready, roads, signals } = input;
  const index = useMemo(() => buildSelectionIndex(roads, signals), [roads, signals]);
  const [handle, setHandle] = useState<SelectionLayerHandle | null>(null);

  useEffect(() => {
    controller.setIndex(index);
  }, [controller, index]);

  // Layers.
  useEffect(() => {
    if (!ready || map === null) return undefined;
    const before = input.beforeId?.(map) ?? selectionAnchor(map);
    const mounted = mountSelectionLayers(map, before);
    setHandle(mounted);
    return () => {
      setHandle(null);
      mounted.remove();
    };
    // `beforeId` is read once, at mount.
  }, [ready, map]);

  // Data and feature state follow the index and the controller.
  useEffect(() => {
    if (handle === null) return undefined;
    handle.setData(index);
    handle.setSelected(controller.snapshot().ids);
    let ids = controller.snapshot().ids;
    return controller.subscribe(() => {
      const next = controller.snapshot().ids;
      if (next === ids) return;
      ids = next;
      handle.setSelected(next);
    });
  }, [handle, index, controller]);

  // Picking, hover and Esc.
  const headKey = (input.headLayerIds ?? []).join(',');
  useEffect(() => {
    if (!ready || map === null || handle === null) return undefined;
    const offPick = installSelectionPicking({
      map: map,
      controller,
      layers: handle,
      ...(headKey === '' ? {} : { headLayerIds: headKey.split(',') }),
      vehicleAt: (p) => input.vehicleAt?.current?.(p) === true,
      raf: input.raf,
      caf: input.caf,
    });
    const target = input.keyTarget?.current ?? map.getCanvasContainer();
    const offEsc = installEscapeClear(target, controller);
    return () => {
      offPick();
      offEsc();
    };
  }, [ready, map, handle, controller, headKey, input.raf, input.caf]);

  // Where the camera looks, for the Helper: on `moveend`, at most once a second.
  useEffect(() => {
    if (!ready || map === null) return undefined;
    const off = startFocusPublisher({
      map: map,
      nowMs: input.nowMs,
      setTimer: input.setTimer ?? ((fn, ms) => setTimeout(fn, ms)),
      clearTimer:
        input.clearTimer ??
        ((h) => {
          clearTimeout(h as ReturnType<typeof setTimeout>);
        }),
      publish: (focus) => {
        controller.setFocus(focus);
      },
    });
    return () => {
      off();
      controller.setFocus(null);
    };
  }, [ready, map, controller, input.nowMs]);
}
