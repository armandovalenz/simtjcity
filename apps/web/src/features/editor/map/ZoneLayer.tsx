// ZoneLayer: draws the places, gateway icons, the place being drawn and the desire lines on the
// shell's map, dims what is outside the Map_Focus of the current step, and relays corner clicks
// while drawing. Renders nothing. The session owns every value; this component only draws it.
import type { TrafficInput } from '@simtj/contracts';
import { useEffect, useMemo, useRef, type ReactElement } from 'react';
import { useMap, useT } from '../../../shared';
import { effectiveDraft } from '../demand/demand-state';
import { layerOpacity } from '../setup/focus/map-focus';
import { useMapFocus } from '../setup/focus/map-focus-context';
import { useDispatch, useEditorState, useGetState } from '../session/store';
import type { MapPort } from './map-port';
import { edgeGeometries } from './sources';
import {
  createZoneController,
  groupOf,
  type ZoneController,
  type ZonePort,
} from './zone-controller';
import {
  desireLineSourceData,
  drawingSourceData,
  gatewaySourceData,
  zoneLabels,
  zonePolygonData,
  type LabelPlan,
} from './zone-sources';
import { ZONE_SRC } from './zone-layers';

/** The part of the real map the layer needs beyond `ZonePort`. */
type Port = ZonePort & {
  project(lngLat: readonly [number, number]): { x: number; y: number };
  on(type: 'mousemove' | 'zoomend' | 'moveend', fn: (event: never) => void): void;
  off(type: 'mousemove' | 'zoomend' | 'moveend', fn: (event: never) => void): void;
};

/** Last label plan, for the measurements in PERFORMANCE.md and the browser tests. */
export const zoneLayerStats: { plan: LabelPlan | null; updates: number } = {
  plan: null,
  updates: 0,
};

const HOVER_PX = 14;

export function ZoneLayer(): ReactElement | null {
  const { map, status } = useMap();
  const t = useT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const getState = useGetState();
  const focus = useMapFocus();
  const port = map === null || status !== 'ready' ? null : (map as unknown as Port);
  const controller = useRef<ZoneController | null>(null);
  const zones = state.zones.kind === 'ready' ? state.zones : null;
  const draft = useMemo(() => effectiveDraft(state), [state.demand, state.zones]);
  const geometries = useMemo(
    () => (state.area === null ? null : edgeGeometries(state.area.roads)),
    [state.area],
  );
  const bbox = state.area?.area.bboxWgs84;
  const inputs: readonly TrafficInput[] = draft?.trafficInputs ?? [];
  const selectedEdge = state.selection?.kind === 'edge' ? state.selection.id : null;
  const selectedLine = state.selection?.kind === 'desireLine' ? state.selection.id : null;
  const live = useRef({ zones, inputs, t, setHover: focus.setHover, getState, dispatch });
  live.current = { zones, inputs, t, setHover: focus.setHover, getState, dispatch };

  // Install and remove the layers with the map.
  useEffect(() => {
    if (port === null) return undefined;
    const c = createZoneController(port);
    controller.current = c;
    return () => {
      c.dispose();
      controller.current = null;
    };
  }, [port]);

  // Polygons, gateways, drawing, desire lines.
  useEffect(() => {
    const c = controller.current;
    if (c === null) return;
    const list = zones?.draft.zones ?? [];
    c.setData(ZONE_SRC.zones, zonePolygonData(list, zones?.selectedZoneId ?? null));
    c.setData(ZONE_SRC.drawing, drawingSourceData(zones?.drawing ?? null));
    const towards: readonly [number, number] =
      bbox === undefined ? [0, 0] : [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
    c.setData(
      ZONE_SRC.gateways,
      geometries === null
        ? { type: 'FeatureCollection', features: [] }
        : gatewaySourceData(list, inputs, geometries, towards, selectedEdge),
    );
    c.setData(ZONE_SRC.desire, desireLineSourceData(draft?.odMatrix ?? [], list, selectedLine));
  }, [port, zones, draft, inputs, geometries, bbox, selectedEdge, selectedLine]);

  // The label budget runs again when the view changes.
  useEffect(() => {
    const c = controller.current;
    if (port === null || c === null) return undefined;
    let frame = 0;
    const run = (): void => {
      const z = live.current.zones;
      const translate = live.current.t;
      const out = zoneLabels({
        zones: z?.draft.zones ?? [],
        inputs: live.current.inputs,
        selectedZoneId: z?.selectedZoneId ?? null,
        project: (p) => {
          const s = port.project([p[0], p[1]]);
          return { x: s.x, y: s.y };
        },
        text: (zone, counts) =>
          zone.kind === 'SURROUNDING' && zone.gatewayEdgeIds.length > 0
            ? `${zone.name}\n${translate('editor.setup.places.cardSummary', {
                enters: String(counts.enters),
                leaves: String(counts.leaves),
              })}`
            : zone.name,
      });
      zoneLayerStats.plan = out.plan;
      zoneLayerStats.updates += 1;
      c.setData(ZONE_SRC.badges, out.data);
    };
    const schedule = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(run);
    };
    run();
    port.on('moveend', schedule);
    port.on('zoomend', schedule);
    return () => {
      cancelAnimationFrame(frame);
      port.off('moveend', schedule);
      port.off('zoomend', schedule);
    };
  }, [port, zones, draft, selectedEdge, t]);

  // Map_Focus: dim what the current step does not look at, and draw at 0 the cells the design
  // table sets to 0 percent (layers are never removed, so the Layers menu can bring them back).
  useEffect(() => {
    const c = controller.current;
    if (c === null) return;
    for (const layer of ['zones', 'gateways', 'desireLines'] as const) {
      const group = groupOf(layer);
      if (group !== null) c.setOpacity(group, layerOpacity(focus.step, layer, focus.overrides));
    }
    c.setNetworkOpacity(layerOpacity(focus.step, 'network', focus.overrides));
  }, [port, focus.step, focus.overrides, state.area]);

  // Corner clicks while drawing, and hover over a gateway icon.
  useEffect(() => {
    if (port === null) return undefined;
    const onClick = (event: { lngLat: { lng: number; lat: number } }): void => {
      const z = live.current.getState().zones;
      if (z.kind !== 'ready' || z.drawing === null) return;
      live.current.dispatch({
        type: 'zoneDrawPoint',
        at: [event.lngLat.lng, event.lngLat.lat],
      });
    };
    const onMove = (event: { point: { x: number; y: number } }): void => {
      const z = live.current.zones;
      const g = geometries;
      if (z === null || g === null) return;
      let best: { edgeId: string; d: number } | null = null;
      for (const zone of z.draft.zones) {
        if (zone.kind !== 'SURROUNDING') continue;
        for (const edgeId of zone.gatewayEdgeIds) {
          const line = g.get(edgeId);
          if (line === undefined || line.length === 0) continue;
          const [first, last] = [line[0], line[line.length - 1]] as [
            readonly [number, number],
            readonly [number, number],
          ];
          for (const end of [first, last]) {
            const s = port.project(end);
            const d = Math.hypot(s.x - event.point.x, s.y - event.point.y);
            if (d <= HOVER_PX && (best === null || d < best.d)) best = { edgeId, d };
          }
        }
      }
      live.current.setHover(best === null ? null : { kind: 'gateway', edgeId: best.edgeId });
    };
    (port as unknown as MapPort).on('click', onClick);
    port.on('mousemove', onMove);
    return () => {
      (port as unknown as MapPort).off('click', onClick);
      port.off('mousemove', onMove);
    };
  }, [port, geometries]);

  return null;
}
