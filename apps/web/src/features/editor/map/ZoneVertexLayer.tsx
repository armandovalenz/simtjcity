// Vertex handles of the selected zone and their drag (Requirements 20.5, 20.7). Only with
// `zones.editVertices` (Admin), outside "Draw zone", with a zone selected. Pointer down within
// HIT_RADIUS_PX of a vertex starts a drag (dragPan off); pointer up dispatches one `move` operation
// to the Zone_Draft, so a drag is one change. The keyboard path is the Vertex_List_Editor, which
// stays the equivalent of this layer. Without `MapPort.project` the handles are not hit-tested.
import { useEffect, useMemo, useRef, type ReactElement } from 'react';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { AUX_SRC } from './layer-ids';
import { zoneVertexLayers } from './layers';
import { zoneVertexSourceData } from './sources';
import { useLayerGroup, useMapPort } from './use-layer-group';
const SOURCES = [AUX_SRC.zoneVertices] as const;
export const HIT_RADIUS_PX = 12;
interface PointerEvent {
  readonly lngLat: { readonly lng: number; readonly lat: number };
}
export function ZoneVertexLayer(): ReactElement | null {
  const port = useMapPort();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const zones = useEditorState().zones;
  const plans = useMemo(() => zoneVertexLayers(), []);
  const zone =
    (zones.kind === 'ready' || zones.kind === 'none') &&
    !zones.networkMismatch &&
    !zones.drawing &&
    zones.save.kind !== 'inFlight' &&
    availability['zones.editVertices']
      ? (zones.draft.zones.find((z) => z.zoneId === zones.selectedZoneId) ?? null)
      : null;
  const group = useLayerGroup(port, zone !== null, SOURCES, plans);
  const vertices = zone?.vertices ?? null;
  const zoneId = zone?.zoneId ?? null;
  const live = useRef(vertices);
  // The vertex handle last grabbed: Delete removes it (keyboard path: the Vertex_List_Editor).
  const grabbed = useRef<number | null>(null);
  live.current = vertices;
  useEffect(() => {
    const g = group.current;
    if (g === null || vertices === null) return;
    g.setData({ [AUX_SRC.zoneVertices]: zoneVertexSourceData(vertices) });
  }, [group, vertices, port]);
  useEffect(() => {
    if (port === null || zoneId === null || port.project === undefined) return undefined;
    const project = port.project.bind(port);
    let dragging: number | null = null;
    grabbed.current = null;
    const down = (event: PointerEvent): void => {
      const list = live.current;
      if (list === null) return;
      const at = project([event.lngLat.lng, event.lngLat.lat]);
      let best = -1;
      let bestDistance = HIT_RADIUS_PX;
      for (const [i, v] of list.entries()) {
        const p = project([v[0], v[1]]);
        const d = Math.hypot(p.x - at.x, p.y - at.y);
        if (d <= bestDistance) {
          best = i;
          bestDistance = d;
        }
      }
      if (best < 0) return;
      dragging = best;
      grabbed.current = best;
      port.dragPan?.disable();
    };
    const up = (event: PointerEvent): void => {
      if (dragging === null) return;
      const index = dragging;
      dragging = null;
      port.dragPan?.enable();
      dispatch({
        type: 'zoneVertexOp',
        zoneId,
        op: { kind: 'move', index, to: [event.lngLat.lng, event.lngLat.lat] },
      });
    };
    port.on('mousedown', down);
    port.on('mouseup', up);
    return () => {
      port.off('mousedown', down);
      port.off('mouseup', up);
      if (dragging !== null) port.dragPan?.enable();
    };
  }, [port, zoneId, dispatch]);
  useEffect(() => {
    if (zoneId === null) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      const index = grabbed.current;
      if (index === null || (event.key !== 'Delete' && event.key !== 'Backspace')) return;
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, select') !== null) return;
      grabbed.current = null;
      dispatch({ type: 'zoneVertexOp', zoneId, op: { kind: 'remove', index } });
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [zoneId, dispatch]);
  return null;
}
