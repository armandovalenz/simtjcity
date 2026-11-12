// Zone_Layer (Requirements 19.2, 19.5 to 19.8, 21.5): read-only for every role. Draws the Active_Zone_Set
// zones (solid for internal, dashed with a hatch for surrounding), the gateway diamonds with their
// label and the Traffic_Input markers of the Demand_Draft. Nothing is drawn on a network mismatch, or
// while the zone set has not loaded (no partial layer, 19.16). The text twin is the Zone_List.
import { useEffect, useMemo, type ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { useEditorState } from '../session/store';
import { AUX_SRC } from './layer-ids';
import { zoneLayers } from './layers';
import { edgeGeometries, gatewaySourceData, zoneSourceData } from './sources';
import { useLayerGroup, useMapPort } from './use-layer-group';

const SOURCES = [AUX_SRC.zones, AUX_SRC.gateways] as const;

export function ZoneLayer(): ReactElement | null {
  const t = useEditorT();
  const port = useMapPort();
  const state = useEditorState();
  const zones = state.zones;
  const shown = zones.kind === 'ready' && zones.zoneSet !== null && !zones.networkMismatch;
  const plans = useMemo(() => zoneLayers(), []);
  const group = useLayerGroup(port, shown, SOURCES, plans);
  const area = state.area;
  const geometries = useMemo(() => (area === null ? null : edgeGeometries(area.roads)), [area]);
  const inputs = state.demand.draft?.trafficInputs ?? [];
  const gatewayText = t('editor.zones.gatewayLabel', { zoneName: '{zoneName}' });
  const enters = t('editor.trafficInput.marker.source');
  const leaves = t('editor.trafficInput.marker.sink');

  useEffect(() => {
    const g = group.current;
    if (g === null || !shown || area === null || geometries === null) return;
    const [west, south, east, north] = area.area.bboxWgs84;
    g.setData({
      [AUX_SRC.zones]: zoneSourceData(zones.zoneSet),
      [AUX_SRC.gateways]: gatewaySourceData(
        zones.zoneSet,
        geometries,
        { west, south, east, north },
        inputs,
        {
          gateway: (zoneName) => gatewayText.replace('{zoneName}', zoneName),
          enters,
          leaves,
        },
      ),
    });
  }, [group, shown, zones.zoneSet, area, geometries, inputs, gatewayText, enters, leaves, port]);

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

  if (!shown) return null;
  return (
    <p
      style={{
        position: 'absolute',
        left: 8,
        bottom: 28,
        margin: 0,
        padding: '4px 8px',
        background: 'var(--surface-raised)',
        color: 'var(--on-surface)',
        fontSize: 12,
        maxWidth: 320,
      }}
    >
      {t('editor.zones.legend')}
    </p>
  );
}
