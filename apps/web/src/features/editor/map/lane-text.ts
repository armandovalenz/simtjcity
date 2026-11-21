// Text of lanes, connections and junctions, shared by the Inspector, the Feature_List and the map
// tooltip, so the three say the same thing (Requirement 26.7). Pure. "Road segment" and
// "intersection" are the UI words; `edge` and `junction` stay in code.
import type { EditorMessageKey } from '../i18n/editor-messages';
import {
  mpsToKmh,
  type NetworkConnection,
  type NetworkJunction,
  type NetworkLane,
} from './network-geometry';

export type Translate = (
  key: EditorMessageKey,
  params?: Readonly<Record<string, string>>,
) => string;

const trim = (n: number): string => String(Math.round(n * 100) / 100);

export function allowText(allow: readonly string[], t: Translate): string {
  return allow.length === 0 ? t('editor.lane.closed') : allow.join(', ');
}

export function laneText(lane: NetworkLane, t: Translate): string {
  return t('editor.lane.description', {
    index: String(lane.index),
    width: trim(lane.widthMeters),
    speed: trim(mpsToKmh(lane.speedMps)),
    allow: allowText(lane.allow, t),
  });
}

/** The same text from the properties of a rendered lane feature (hover tooltip). */
export function laneTextFromProperties(p: Readonly<Record<string, unknown>>, t: Translate): string {
  const allow = typeof p['allow'] === 'string' && p['allow'] !== '' ? p['allow'].split(',') : [];
  return t('editor.lane.description', {
    index: String(p['index']),
    width: trim(Number(p['widthMeters'])),
    speed: trim(Number(p['speedKmh'])),
    allow: allowText(allow, t),
  });
}

export function junctionTypeText(type: NetworkJunction['type'], t: Translate): string {
  return t(`editor.junction.type.${type}`);
}

export function connectionText(connection: NetworkConnection, t: Translate): string {
  return t('editor.inspector.connectionRow', {
    direction: t(`editor.connection.direction.${connection.direction}`),
    from: connection.fromLaneId,
    to: connection.toLaneId,
    tls: connection.tlsId === null ? '' : t('editor.connection.tls'),
  });
}
