// Applies Map_Focus to the layers of one group, after the group is installed and again after a
// style reload re-adds them (the group re-registers its layers on `style.load`).
import { useEffect, useMemo } from 'react';
import { applyFocusOps, focusOps } from './focus-opacity';
import type { LayerPlan } from './layers';
import type { MapPort } from './map-port';
export function useFocusOpacity(
  port: MapPort | null,
  enabled: boolean,
  plans: readonly LayerPlan[],
  factor: number,
): void {
  const ops = useMemo(() => focusOps(plans, factor), [plans, factor]);
  useEffect(() => {
    if (port === null || !enabled) return undefined;
    const apply = (): void => {
      applyFocusOps(port, ops);
    };
    apply();
    port.on('style.load', apply);
    return () => {
      port.off('style.load', apply);
    };
  }, [port, enabled, ops]);
}
