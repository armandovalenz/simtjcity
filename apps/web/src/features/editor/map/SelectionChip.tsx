// Floating label at the selected road segment (R28): name or "Unnamed road segment", length,
// direction arrow and lanes. It repeats what the Inspector says, so it is hidden from assistive
// technology like the lane tooltip (the map is supplementary, 26.7). It follows the map while it moves.
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import type { FeatureIndex } from '@simtj/geospatial';
import { useT } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { useEffectiveNetwork } from '../panels/use-effective';
import { useEditorState } from '../session/store';
import type { MapPort } from './map-port';
import { useGeometryIndex } from './use-geometry-index';
const EARTH_METERS_PER_DEGREE = 111_320;
type Position = readonly number[];
/** Pure: length of a WGS84 polyline in meters (equirectangular, fine at street scale). */
export function polylineLengthMeters(line: readonly Position[]): number {
  let total = 0;
  for (let i = 0; i + 1 < line.length; i += 1) {
    const a = line[i] as Position;
    const b = line[i + 1] as Position;
    const kx =
      EARTH_METERS_PER_DEGREE * Math.cos((((a[1] ?? 0) + (b[1] ?? 0)) / 2) * (Math.PI / 180));
    total += Math.hypot(
      ((b[0] ?? 0) - (a[0] ?? 0)) * kx,
      ((b[1] ?? 0) - (a[1] ?? 0)) * EARTH_METERS_PER_DEGREE,
    );
  }
  return total;
}
/** Pure: the middle vertex of a polyline, where the chip anchors. */
export function anchorOf(line: readonly Position[]): [number, number] | null {
  const p = line[Math.floor((line.length - 1) / 2)];
  return p === undefined ? null : [p[0] ?? 0, p[1] ?? 0];
}
export const DIRECTION_ARROW = {
  ONE_WAY_FORWARD: '→',
  ONE_WAY_REVERSE: '←',
  TWO_WAY: '↔',
} as const;
function edgeLine(index: FeatureIndex, edgeId: string): readonly Position[] | null {
  return index.edges.find((e) => e.edgeId === edgeId)?.coordinates ?? null;
}
export function SelectionChip({ port }: { readonly port: MapPort }): ReactElement | null {
  const t = useT();
  const te = useEditorT();
  const state = useEditorState();
  const eff = useEffectiveNetwork();
  const geometry = useGeometryIndex();
  const [, bump] = useState(0);
  useEffect(() => {
    const onMove = (): void => {
      bump((n) => n + 1);
    };
    port.on('move', onMove);
    return () => {
      port.off('move', onMove);
    };
  }, [port]);
  const selection = state.selection;
  const area = state.area;
  const edgeId = selection?.kind === 'edge' ? selection.id : null;
  const line = useMemo(
    () => (area === null || edgeId === null ? null : edgeLine(area.featureIndex, edgeId)),
    [area, edgeId],
  );
  if (area === null || edgeId === null || line === null || port.project === undefined) return null;
  const info = area.context.edges.get(edgeId);
  const anchor = anchorOf(line);
  if (info === undefined || anchor === null) return null;
  const direction = eff?.direction.get(edgeId) ?? info.baseDirection;
  const lanes =
    geometry?.lanesByEdge.get(edgeId)?.length ??
    area.roads.features.reduce(
      (n, f) => (f.id === edgeId && f.properties.kind === 'edge' ? f.properties.laneCount : n),
      0,
    );
  const directionText =
    direction === 'ONE_WAY_FORWARD'
      ? t('editor.direction.oneWayForward')
      : direction === 'ONE_WAY_REVERSE'
        ? t('editor.direction.oneWayReverse')
        : t('editor.direction.twoWay');
  const at = port.project([anchor[0], anchor[1]]);
  return createPortal(
    <div
      aria-hidden="true"
      data-testid="selection-chip"
      className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-full border border-line bg-raised px-3 py-1 text-xs font-semibold text-on-surface shadow-md"
      style={{ left: at.x, top: at.y - 8 }}
    >
      <span className="mr-1" title={directionText}>
        {DIRECTION_ARROW[direction]}
      </span>
      {te('editor.v2.chip.summary', {
        name: info.name ?? te('editor.v2.chip.unnamed'),
        length: String(Math.round(polylineLengthMeters(line))),
        direction: DIRECTION_ARROW[direction],
        lanes: String(lanes),
      })}
    </div>,
    port.getCanvasContainer(),
  );
}
