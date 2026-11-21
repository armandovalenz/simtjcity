// Zone set field errors (Requirement 20.12). Pure. One row per field error, named by the zone it
// belongs to, using the draft's zone order (`/zones/features/{i}`).
import { MAX_ZONES, type FieldError } from '@simtj/contracts';
import type { LocalMessageKey } from '../i18n/editor-messages';
import type { ZoneDraft } from './zone-draft';

export interface ZoneErrorRow {
  readonly path: string;
  readonly code: string;
  readonly key: LocalMessageKey | null;
  /** The zone the path names, or `null` when the path has no feature index. */
  readonly zoneName: string | null;
  readonly params: Readonly<Record<string, string>>;
}

const ZONE_FEATURE = /^\/zones\/features\/(\d+)(?:\/|$)/;
const GATEWAY_ENTRY = /^\/zones\/features\/\d+\/properties\/gatewayEdgeIds\/(\d+)$/;

const ROW_KEYS: Readonly<Record<string, LocalMessageKey>> = {
  INVALID_POLYGON: 'editor.zones.error.INVALID_POLYGON',
  SELF_INTERSECTING: 'editor.zones.error.SELF_INTERSECTING',
  OUTSIDE_SERVICE_REGION: 'editor.zones.error.OUTSIDE_SERVICE_REGION',
  INTERNAL_ZONE_OUTSIDE_STUDY_AREA: 'editor.zones.error.INTERNAL_ZONE_OUTSIDE_STUDY_AREA',
  SURROUNDING_ZONE_INSIDE_STUDY_AREA: 'editor.zones.error.SURROUNDING_ZONE_INSIDE_STUDY_AREA',
  GATEWAY_EDGE_UNKNOWN: 'editor.zones.error.GATEWAY_EDGE_UNKNOWN',
  GATEWAY_EDGE_NOT_ON_BOUNDARY: 'editor.zones.error.GATEWAY_EDGE_NOT_ON_BOUNDARY',
  DUPLICATE_ZONE_ID: 'editor.zones.error.DUPLICATE_ZONE_ID',
  DUPLICATE_ZONE_NAME: 'editor.zones.error.DUPLICATE_ZONE_NAME',
  TOO_MANY_ZONES: 'editor.zones.error.TOO_MANY_ZONES',
  ZONE_HAS_NO_EDGES: 'editor.zones.error.ZONE_HAS_NO_EDGES',
  NETWORK_NOT_READY: 'editor.zones.error.NETWORK_NOT_READY',
};

/** The catalog key of a zone-set field code, or `null` for a code with no zone-specific copy. */
export function zoneErrorKey(code: string): LocalMessageKey | null {
  return ROW_KEYS[code] ?? null;
}

export function zoneSetErrorRows(
  fieldErrors: readonly FieldError[],
  draft: ZoneDraft,
  maxZones: string = String(MAX_ZONES),
): ZoneErrorRow[] {
  return fieldErrors.map((fieldError) => {
    const match = ZONE_FEATURE.exec(fieldError.path);
    const index = match === null ? null : Number(match[1]);
    const zone = index === null ? undefined : draft.zones[index];
    const zoneName = zone?.name ?? null;
    const params: Record<string, string> = { maxZones };
    if (zoneName !== null) params['zoneName'] = zoneName;
    const gateway = GATEWAY_ENTRY.exec(fieldError.path);
    if (gateway !== null && zone !== undefined) {
      const edgeId = zone.gatewayEdgeIds[Number(gateway[1])];
      if (edgeId !== undefined) params['edgeId'] = edgeId;
    }
    return {
      path: fieldError.path,
      code: fieldError.code,
      key: zoneErrorKey(fieldError.code),
      zoneName,
      params,
    };
  });
}
