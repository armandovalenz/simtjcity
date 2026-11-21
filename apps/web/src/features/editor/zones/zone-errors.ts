// Zone set field errors by zone name (2d-editor Requirement 20.12, scenario-setup-ux R4.7). Pure.
// One row per field error. The zone is found from `/zones/features/{i}`; a path without an index
// has no zone name. The server `message` is never used: the view picks words from the catalog by
// code.
import type { ZoneDraft } from './zone-draft';

export interface FieldErrorLike {
  readonly path: string;
  readonly code: string;
}

export interface ZoneErrorRow {
  readonly zoneId: string | null;
  readonly zoneName: string | null;
  readonly code: string;
  readonly path: string;
}

const INDEXED = /^\/zones\/features\/(\d+)(?:\/|$)/;

export function zoneSetErrorRows(
  fieldErrors: readonly FieldErrorLike[],
  draft: ZoneDraft,
): ZoneErrorRow[] {
  return fieldErrors.map((f) => {
    const match = INDEXED.exec(f.path);
    const zone = match === null ? undefined : draft.zones[Number(match[1])];
    return {
      zoneId: zone?.zoneId ?? null,
      zoneName: zone?.name ?? null,
      code: f.code,
      path: f.path,
    };
  });
}

/** Codes that have their own plain sentence in the catalog (`editor.setup.zoneError.<code>`). */
export const KNOWN_ZONE_ERROR_CODES = [
  'INTERNAL_ZONE_OUTSIDE_STUDY_AREA',
  'SURROUNDING_ZONE_INSIDE_STUDY_AREA',
  'GATEWAY_EDGE_UNKNOWN',
  'GATEWAY_EDGE_NOT_ON_BOUNDARY',
  'DUPLICATE_ZONE_ID',
  'DUPLICATE_ZONE_NAME',
  'TOO_MANY_ZONES',
  'ZONE_HAS_NO_EDGES',
  'ZONE_TOO_MANY_EDGES',
  'INVALID_POLYGON',
  'SELF_INTERSECTING',
  'OUT_OF_RANGE',
  'INVARIANT_VIOLATED',
] as const;
export type KnownZoneErrorCode = (typeof KNOWN_ZONE_ERROR_CODES)[number];

export function isKnownZoneErrorCode(code: string): code is KnownZoneErrorCode {
  return (KNOWN_ZONE_ERROR_CODES as readonly string[]).includes(code);
}
