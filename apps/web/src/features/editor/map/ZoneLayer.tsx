// Zone_Layer (Requirements 19.2, 19.5 to 19.8, 21.5; scenario-setup-ux R9): read-only for every
// role. Draws the Active_Zone_Set zones (solid for internal, dashed with a hatch for surrounding),
// one label per zone ("name" and "{n} entrances, {m} exits") under the 12-label budget, icon-only
// gateway diamonds and the Traffic_Input markers of the Demand_Draft. A popover names the street,
// the entrance or exit state and the zone of a gateway on hover or focus. Nothing is drawn on a
// network mismatch, or while the zone set has not loaded (no partial layer, 19.16). The text twin is
// the Zone_List, which says the same in words; the legend lives in the Map key.
import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import { zoneCentroid } from '../demand/logic/desire-lines';
import { trafficInputState } from '../demand/logic/traffic-inputs';
import { useEditorT } from '../i18n/editor-messages';
import { useMapFocusOpacity } from '../setup/focus/setup-focus';
import { useEditorState } from '../session/store';
import { zoneCounts } from '../zones/zone-counts';
import { useEdgeName } from './edge-name';
import { useFocusedGateway } from './gateway-focus';
import { AUX_LAYER, AUX_SRC } from './layer-ids';
import { zoneLayers } from './layers';
import { edgeGeometries, gatewaySourceData, zoneSourceData, type ZoneLabelPlan } from './sources';
import { useFocusOpacity } from './use-focus-opacity';
import { useLayerGroup, useMapPort } from './use-layer-group';
import { planZoneLabels, polygonSize, type ZoneLabelInput } from './zone-label-plan';

const SOURCES = [AUX_SRC.zones, AUX_SRC.gateways] as const;
const GATEWAY_LAYERS = [AUX_LAYER.gatewayDiamond, AUX_LAYER.trafficInput] as const;
// The layers Map_Focus dims or hides per step: places (outline, hatch, label) and entrances.
const PLACE_LAYER_IDS: ReadonlySet<string> = new Set([
  AUX_LAYER.zonesHatch,
  AUX_LAYER.zonesInternalOutline,
  AUX_LAYER.zonesSurroundingOutline,
  AUX_LAYER.zonesLabel,
]);

interface Hovered {
  readonly edgeId: string;
  readonly zoneId: string;
  readonly x: number;
  readonly y: number;
}

const signature = (m: ReadonlyMap<string, ZoneLabelPlan>): string =>
  [...m].map(([id, p]) => `${id}:${p.labeled ? '1' : '0'}:${p.text}`).join('|');

export function ZoneLayer(): ReactElement | null {
  const t = useEditorT();
  const port = useMapPort();
  const state = useEditorState();
  const edgeName = useEdgeName();
  const focused = useFocusedGateway();
  const zones = state.zones;
  const shown = zones.kind === 'ready' && zones.zoneSet !== null && !zones.networkMismatch;
  const plans = useMemo(() => zoneLayers(), []);
  const group = useLayerGroup(port, shown, SOURCES, plans);
  const focus = useMapFocusOpacity();
  const placePlans = useMemo(() => plans.filter((p) => PLACE_LAYER_IDS.has(p.spec.id)), [plans]);
  const gatewayPlans = useMemo(
    () => plans.filter((p) => (GATEWAY_LAYERS as readonly string[]).includes(p.spec.id)),
    [plans],
  );
  useFocusOpacity(port, shown, placePlans, focus.zones);
  useFocusOpacity(port, shown, gatewayPlans, focus.gateways);
  const area = state.area;
  const geometries = useMemo(() => (area === null ? null : edgeGeometries(area.roads)), [area]);
  const inputs = useMemo(
    () => state.demand.draft?.trafficInputs ?? [],
    [state.demand.draft?.trafficInputs],
  );
  const gatewayText = t('editor.zones.gatewayLabel', { zoneName: '{zoneName}' });
  const enters = t('editor.trafficInput.marker.source');
  const leaves = t('editor.trafficInput.marker.sink');
  const [hovered, setHovered] = useState<Hovered | null>(null);
  const [labelPlan, setLabelPlan] = useState<ReadonlyMap<string, ZoneLabelPlan>>(new Map());

  const zoneSet = shown ? zones.zoneSet : null;
  const selectedZoneId = zones.selectedZoneId;

  const gatewayData = useMemo(() => {
    if (zoneSet === null || area === null || geometries === null) return null;
    const [west, south, east, north] = area.area.bboxWgs84;
    return gatewaySourceData(zoneSet, geometries, { west, south, east, north }, inputs, {
      gateway: (zoneName) => gatewayText.replace('{zoneName}', zoneName),
      enters,
      leaves,
    });
  }, [zoneSet, area, geometries, inputs, gatewayText, enters, leaves]);

  // Where each gateway marker sits, for the focus popover.
  const gatewayPoints = useMemo(() => {
    const out = new Map<string, readonly [number, number]>();
    for (const f of gatewayData?.features ?? []) {
      if (f.properties['kind'] === 'gateway' && f.geometry.type === 'Point') {
        out.set(`${String(f.properties['zoneId'])}|${String(f.properties['edgeId'])}`, [
          f.geometry.coordinates[0],
          f.geometry.coordinates[1],
        ]);
      }
    }
    return out;
  }, [gatewayData]);

  // Label budget: recomputed when the zones, the counts or the camera change (R9.4).
  const labelInputs = useMemo((): ZoneLabelInput[] => {
    if (zoneSet === null) return [];
    return zoneSet.features.map((zone) => {
      const p = zone.properties;
      const c = zoneCounts(p, inputs);
      const badge =
        c.entrances + c.exits === 0
          ? null
          : t('editor.zones.badge', {
              entrances: String(c.entrances),
              exits: String(c.exits),
            });
      return {
        zoneId: p.zoneId,
        kind: p.kind,
        name: p.name,
        badge,
        size: polygonSize(zone.geometry.coordinates[0] ?? []),
        selected: p.zoneId === selectedZoneId,
        anchor: null,
      };
    });
  }, [zoneSet, inputs, selectedZoneId, t]);
  const recompute = useCallback((): void => {
    if (zoneSet === null) return;
    const centroids = new Map(
      zoneSet.features.map((f) => [f.properties.zoneId, zoneCentroid(f.geometry)] as const),
    );
    const withAnchors = labelInputs.map((z) => {
      const at = centroids.get(z.zoneId);
      return {
        ...z,
        anchor:
          port?.project === undefined || at === undefined ? null : port.project([at[0], at[1]]),
      };
    });
    const next = planZoneLabels(withAnchors);
    setLabelPlan((prev) => (signature(prev) === signature(next) ? prev : next));
  }, [zoneSet, labelInputs, port]);
  useEffect(() => {
    recompute();
    if (port === null) return undefined;
    let frame = 0;
    const onMove = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(recompute);
    };
    port.on('move', onMove);
    return () => {
      cancelAnimationFrame(frame);
      port.off('move', onMove);
    };
  }, [port, recompute]);

  useEffect(() => {
    const g = group.current;
    if (g === null || !shown || zoneSet === null || gatewayData === null) return;
    g.setData({
      [AUX_SRC.zones]: zoneSourceData(zoneSet, labelPlan),
      [AUX_SRC.gateways]: gatewayData,
    });
  }, [group, shown, zoneSet, gatewayData, labelPlan, port]);

  useEffect(() => {
    const g = group.current;
    if (g === null) return;
    const id = zones.selectedZoneId;
    g.setFeatureState(
      id === null
        ? new Map()
        : new Map([
            [`${AUX_SRC.zones}|${id}`, { source: AUX_SRC.zones, id, selected: true, issue: false }],
          ]),
    );
  }, [group, zones.selectedZoneId, shown, port]);

  // Hover popover: the gateway marker under the pointer.
  useEffect(() => {
    if (port === null || !shown || port.queryRenderedFeatures === undefined) return undefined;
    const query = port.queryRenderedFeatures.bind(port);
    const move = (event: { point: { x: number; y: number } }): void => {
      const hit = query(event.point, { layers: GATEWAY_LAYERS })[0];
      const edgeId = hit?.properties['edgeId'];
      const zoneId = hit?.properties['zoneId'];
      setHovered(
        typeof edgeId === 'string' && typeof zoneId === 'string'
          ? { edgeId, zoneId, x: event.point.x, y: event.point.y }
          : null,
      );
    };
    const out = (): void => {
      setHovered(null);
    };
    port.on('mousemove', move);
    port.on('mouseout', out);
    return () => {
      port.off('mousemove', move);
      port.off('mouseout', out);
    };
  }, [port, shown]);

  if (!shown) return null;

  // Focus beats hover: a keyboard user is pointing at the list row.
  let target: Hovered | null = hovered;
  if (focused !== null) {
    const at = gatewayPoints.get(`${focused.zoneId}|${focused.edgeId}`);
    const p = at === undefined ? undefined : port?.project?.([at[0], at[1]]);
    if (p !== undefined) target = { ...focused, x: p.x, y: p.y };
  }
  const zoneName = zoneSet?.features.find((f) => f.properties.zoneId === target?.zoneId)?.properties
    .name;
  if (target === null || zoneName === undefined) return null;
  return (
    <div
      role="tooltip"
      data-testid="gateway-popover"
      className="pointer-events-none absolute z-20 max-w-64 rounded-md border border-line bg-raised px-2 py-1 text-xs text-on-surface shadow-md"
      style={{ left: target.x + 12, top: target.y + 12 }}
    >
      {t('editor.gateway.popover', {
        street: edgeName(target.edgeId),
        state: t(`editor.trafficInput.state.${trafficInputState(inputs, target.edgeId)}`),
        zoneName,
      })}
    </div>
  );
}
