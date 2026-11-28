// SelectionBinding: mounts the map side of the replay selection inside a `MapProvider` subtree
// (the 3D replay). It renders nothing. The 2D replay calls `useSelectionBinding` from
// `Replay2DLayer` directly, which already reads the editor's map.
import type { RefObject } from 'react';
import { useMap } from '../../../shared';
import type { SignalRef } from '../scene/geometry-protocol';
import type { RoadsIndex } from '../session/roads';
import type { SelectionController } from './selection-controller';
import { useSelectionBinding } from './use-selection-binding';

export interface SelectionBindingProps {
  controller: SelectionController;
  roads: RoadsIndex | null;
  signals: readonly SignalRef[];
  headLayerIds?: readonly string[];
  vehicleAt?: RefObject<((point: { x: number; y: number }) => boolean) | null>;
  keyTarget?: RefObject<HTMLElement | null>;
  raf: (fn: () => void) => number;
  caf: (id: number) => void;
  nowMs: () => number;
}

export function SelectionBinding(p: SelectionBindingProps): null {
  const { map, status } = useMap();
  useSelectionBinding({
    controller: p.controller,
    map,
    ready: status === 'ready' && map !== null,
    roads: p.roads,
    signals: p.signals,
    ...(p.headLayerIds === undefined ? {} : { headLayerIds: p.headLayerIds }),
    ...(p.vehicleAt === undefined ? {} : { vehicleAt: p.vehicleAt }),
    ...(p.keyTarget === undefined ? {} : { keyTarget: p.keyTarget }),
    raf: p.raf,
    caf: p.caf,
    nowMs: p.nowMs,
  });
  return null;
}
