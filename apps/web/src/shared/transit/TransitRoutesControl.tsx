// TransitRoutesControl: the one component a feature mounts. It owns the layer state, renders the
// toggle and legend panel, and draws the overlay on the surrounding MapProvider's map. Default off.
import type { ReactElement } from 'react';
import { findSelected } from './transit-details';
import { TransitRoutesOverlay } from './TransitRoutesOverlay';
import { TransitRoutesPanel } from './TransitRoutesPanel';
import { useTransitRoutes } from './use-transit-routes';
import type { UseTransitCatalogOptions } from './use-transit-catalog';

export interface TransitRoutesControlProps {
  /** Insert the overlay layers below this layer id; falls back to below the first label layer. */
  beforeId?: string;
  /** For tests. */
  fetchFn?: UseTransitCatalogOptions['fetchFn'];
  /** For tests. */
  now?: UseTransitCatalogOptions['now'];
}

export function TransitRoutesControl({
  beforeId,
  fetchFn,
  now,
}: TransitRoutesControlProps): ReactElement {
  const controller = useTransitRoutes({
    ...(fetchFn === undefined ? {} : { fetchFn }),
    ...(now === undefined ? {} : { now }),
  });
  const { ui, catalog } = controller;
  return (
    <>
      <TransitRoutesPanel controller={controller} />
      <TransitRoutesOverlay
        data={catalog.data}
        enabled={ui.enabled}
        hiddenOperators={ui.hiddenOperators}
        selection={ui.selection}
        onSelect={(selection) => {
          controller.select(
            selection,
            selection === null ? undefined : findSelected(catalog.data, selection)?.properties.name,
          );
        }}
        {...(beforeId === undefined ? {} : { beforeId })}
      />
    </>
  );
}
