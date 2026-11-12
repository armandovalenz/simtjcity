// Installs a LayerGroup on the shell's map while `enabled`, and removes it on unmount or when the
// map goes away (maplibre-source-wiring: sources and layers live and die with their owner).
import { useEffect, useRef } from 'react';
import { useMap } from '../../../shared';
import { createLayerGroup, type LayerGroup } from './layer-group';
import type { LayerPlan } from './layers';
import type { MapPort } from './map-port';

export function useMapPort(): MapPort | null {
  const { map, status } = useMap();
  return map === null || status !== 'ready' ? null : (map as unknown as MapPort);
}

export function useLayerGroup(
  port: MapPort | null,
  enabled: boolean,
  sourceIds: readonly string[],
  plans: readonly LayerPlan[],
): React.RefObject<LayerGroup | null> {
  const group = useRef<LayerGroup | null>(null);
  // Plans carry translated labels; a language change re-installs the group with the new text.
  const planKey = JSON.stringify(plans.map((p) => p.spec));
  useEffect(() => {
    if (port === null || !enabled) return undefined;
    const created = createLayerGroup(port, sourceIds, plans);
    group.current = created;
    return () => {
      created.dispose();
      group.current = null;
    };
    // `plans` is compared by content through `planKey`.
  }, [port, enabled, planKey]);
  return group;
}
