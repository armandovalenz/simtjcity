// The map's Map key and Layers menu, driven by the current Setup_Step (scenario-setup-ux R9). The
// user's Layers choices live in the MapFocusProvider, which the zone layers read too. Rendered
// inside the map container, so it sits over the map.
import type { ReactElement } from 'react';
import { useMapFocus } from './focus/map-focus-context';
import { MapKey } from './MapKey';
import { MapPopover } from './MapPopover';

export function MapDecor(): ReactElement {
  const { step, overrides, setOverride } = useMapFocus();
  return (
    <>
      <MapKey step={step} overrides={overrides} onOverride={setOverride} />
      <MapPopover />
    </>
  );
}
