// Hover tooltip of the map (Requirement 26.4): lane index, width, speed and allowed classes under
// the pointer. It repeats what the Inspector and the Feature_List already say, so it is hidden
// from assistive technology (the map is supplementary, 26.7).
import { useEffect, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { useEditorT } from '../i18n/editor-messages';
import { LAYER } from './layer-ids';
import { laneTextFromProperties } from './lane-text';
import type { MapPointerEvent, MapPort } from './map-port';

const HOVER_LAYERS = [LAYER.lanesFill, LAYER.lanesAux] as const;

export function LaneTooltip({ port }: { readonly port: MapPort }): ReactElement | null {
  const t = useEditorT();
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);
  useEffect(() => {
    const onMove = (event: MapPointerEvent): void => {
      const hit = port.queryRenderedFeatures?.(event.point, { layers: HOVER_LAYERS })[0];
      setHover(
        hit === undefined
          ? null
          : { x: event.point.x, y: event.point.y, text: laneTextFromProperties(hit.properties, t) },
      );
    };
    const onOut = (): void => {
      setHover(null);
    };
    port.on('mousemove', onMove);
    port.on('mouseout', onOut);
    return () => {
      port.off('mousemove', onMove);
      port.off('mouseout', onOut);
    };
  }, [port, t]);
  if (hover === null) return null;
  return createPortal(
    <div
      aria-hidden="true"
      data-testid="lane-tooltip"
      className="pointer-events-none absolute z-10 rounded-md border border-line bg-raised px-2 py-1 text-xs text-on-surface shadow-md"
      style={{ left: hover.x + 12, top: hover.y + 12 }}
    >
      {hover.text}
    </div>,
    port.getCanvasContainer(),
  );
}
