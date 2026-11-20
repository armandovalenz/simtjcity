// SidewalksFeatureCollection (sidewalk-geometry proposal, C-1, DC-46): the
// `sidewalks.geojson` document of one network revision. It is decorative
// geometry for the 3D playback pedestrian layer. SUMO never reads it, and no
// trajectory, metric or comparison depends on it (product.md truthfulness
// rules 1, 2 and 7).
//
// - `visualOnly` is the literal `true`; a document that says `false` is rejected.
// - `dataLabel` is the literal `DECORATIVE_SIDEWALKS`, the label a UI shows with it.
// - A feature has one of three shapes (hosted line, footway line, crossing point), told
//   apart by `properties.kind` and `properties.source`:
//     DERIVED_OFFSET     `sw:<hostEdgeId>:<L|R>`  line offset from a host edge, no OSM tag
//     OSM_SIDEWALK_TAG   `sw:<hostEdgeId>:<L|R>`  line offset from a host edge, a tag says it exists
//     OSM_FOOTWAY        `fw:<osmWayId>:<seq>`    mapped OSM footway geometry
//     OSM_NODE           `cr:<osmNodeId>`         a mapped OSM crossing node (a Point)
//   A crossing exists only where OSM maps one; a derived crossing is fabrication, so
//   no other `source` is allowed on a crossing.
// - `checkSidewalksFeature` enforces what each source requires and forbids (kind, geometry
//   type, ID prefix, required and foreign properties)..
// - Coordinates are WGS84 `[longitude, latitude]`. SUMO local x/y never appears.
//
// Not enforced by the contract, because it adds no safety the reader does not already
// need to check: that an `sw:` ID embeds the feature's own `hostEdgeId` and
// `side`, that feature IDs are unique, and that `hostEdgeId` resolves in the
// network revision. The reader in `@simtj/geospatial` checks the last one against
// the revision's `NetworkIdIndex`.
import { z } from 'zod';
import { MAX_SUMO_ID_LENGTH } from '../constants/bounds.js';
import {
  boundedArray,
  boundedPositiveNumber,
  boundedSafeInt,
  boundedString,
} from '../primitives/bounded.js';
import { PositionSchema } from '../primitives/geo.js';
import { ID_SCHEMAS, SumoIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';

/** The three places a sidewalk line comes from, and the one place a crossing comes from. */
export const SIDEWALK_SOURCES = ['OSM_FOOTWAY', 'OSM_SIDEWALK_TAG', 'DERIVED_OFFSET'] as const;
export type SidewalkSource = (typeof SIDEWALK_SOURCES)[number];
export const SidewalkSourceSchema = z.enum(SIDEWALK_SOURCES);

/** Side of the host edge, relative to the edge direction. */
export const SIDEWALK_SIDES = ['LEFT', 'RIGHT'] as const;
export const SidewalkSideSchema = z.enum(SIDEWALK_SIDES);

/** The only `source` a crossing feature may carry. */
export const CROSSING_SOURCE = 'OSM_NODE' as const;

/** The label a UI shows beside sidewalk geometry. */
export const DECORATIVE_SIDEWALKS = 'DECORATIVE_SIDEWALKS' as const;

const SIDEWALK_ID_BODY = `[!-.0-~]{1,${String(MAX_SUMO_ID_LENGTH)}}`;
/** `sw:<hostEdgeId>:L` or `:R`. A host edge ID is a SUMO ID, so it never contains `/`. */
export const SIDEWALK_ID_PATTERN = new RegExp(`^sw:${SIDEWALK_ID_BODY}:[LR]$`);
/** `fw:<osmWayId>:<seq>`: the way ID and a 0-based piece number. */
export const FOOTWAY_ID_PATTERN = /^fw:[0-9]{1,19}:[0-9]{1,6}$/;
/** `cr:<osmNodeId>`. */
export const CROSSING_ID_PATTERN = /^cr:[0-9]{1,19}$/;
/** Any one of the three feature ID shapes; the prefix is then matched to the source by refinement. */
export const FEATURE_ID_PATTERN = new RegExp(
  `^(sw:${SIDEWALK_ID_BODY}:[LR]|fw:[0-9]{1,19}:[0-9]{1,6}|cr:[0-9]{1,19})$`,
);
/** An OSM `highway` or `crossing` tag value. */
export const OSM_TAG_VALUE_PATTERN = /^[a-z][a-z_]*$/;

/** A GeoJSON LineString of at least two WGS84 positions. */
const LineStringSchema = z.strictObject({
  type: z.literal('LineString'),
  coordinates: boundedArray(PositionSchema, 'MAX_POLYLINE_POSITIONS', 2),
});
/** A GeoJSON Point. */
const PointSchema = z.strictObject({
  type: z.literal('Point'),
  coordinates: PositionSchema,
});
/** Discriminated on `type`, so a bound failure inside a geometry is reported at its own path. */
const SidewalksGeometrySchema = z.discriminatedUnion('type', [LineStringSchema, PointSchema]);

const OsmIdSchema = boundedSafeInt(1);
const OsmTagValueSchema = boundedString('MAX_OSM_TAG_VALUE_LENGTH', {
  min: 1,
  pattern: OSM_TAG_VALUE_PATTERN,
});

export const SIDEWALK_FEATURE_KINDS = ['sidewalk', 'crossing'] as const;

/**
 * All properties of the three feature shapes. Which fields a feature may and must carry
 * depends on `kind` and `source`; `checkSidewalksFeature` enforces it, so a bound failure
 * is still reported at the field's own path.
 */
const SidewalksPropertiesSchema = z.strictObject({
  kind: z.enum(SIDEWALK_FEATURE_KINDS),
  source: z.enum([...SIDEWALK_SOURCES, CROSSING_SOURCE]),
  side: SidewalkSideSchema.optional(),
  hostEdgeId: SumoIdSchema.optional(),
  osmWayIds: boundedArray(OsmIdSchema, 'MAX_OSM_IDS_PER_FEATURE').optional(),
  offsetMeters: boundedPositiveNumber('MAX_SIDEWALK_OFFSET_METERS').optional(),
  highwayClass: OsmTagValueSchema.optional(),
  osmNodeId: OsmIdSchema.optional(),
  crossing: OsmTagValueSchema.optional(),
});

const AnyFeatureIdSchema = boundedString('MAX_SIDEWALK_FEATURE_ID_LENGTH', {
  min: 1,
  pattern: FEATURE_ID_PATTERN,
});

export const SidewalksFeatureSchema = z.strictObject({
  type: z.literal('Feature'),
  id: AnyFeatureIdSchema,
  geometry: SidewalksGeometrySchema,
  properties: SidewalksPropertiesSchema,
});
export type SidewalksFeature = z.infer<typeof SidewalksFeatureSchema>;

type PropertyName = Exclude<keyof SidewalksFeature['properties'], 'kind' | 'source'>;

interface SourceRule {
  /** `kind` the source belongs to. */
  readonly kind: (typeof SIDEWALK_FEATURE_KINDS)[number];
  readonly geometry: 'LineString' | 'Point';
  readonly idPrefix: 'sw:' | 'fw:' | 'cr:';
  readonly required: readonly PropertyName[];
  readonly optional: readonly PropertyName[];
}

const HOSTED_RULE: SourceRule = {
  kind: 'sidewalk',
  geometry: 'LineString',
  idPrefix: 'sw:',
  required: ['side', 'hostEdgeId', 'osmWayIds', 'offsetMeters'],
  optional: ['highwayClass'],
};

/** What each `source` requires and allows. The single table both languages mirror. */
export const SIDEWALK_SOURCE_RULES: Readonly<Record<string, SourceRule>> = Object.freeze({
  DERIVED_OFFSET: HOSTED_RULE,
  OSM_SIDEWALK_TAG: HOSTED_RULE,
  OSM_FOOTWAY: {
    kind: 'sidewalk',
    geometry: 'LineString',
    idPrefix: 'fw:',
    required: ['osmWayIds'],
    optional: ['highwayClass'],
  },
  OSM_NODE: {
    kind: 'crossing',
    geometry: 'Point',
    idPrefix: 'cr:',
    required: ['osmNodeId'],
    optional: ['crossing'],
  },
});

/** Every property name `SIDEWALK_SOURCE_RULES` governs, in the order issues are reported. */
const GOVERNED_PROPERTIES: readonly PropertyName[] = [
  'side',
  'hostEdgeId',
  'osmWayIds',
  'offsetMeters',
  'highwayClass',
  'osmNodeId',
  'crossing',
];

interface FeatureIssue {
  readonly path: readonly (string | number)[];
  readonly fieldCode: 'INVARIANT_VIOLATED' | 'REQUIRED' | 'TOO_FEW_ITEMS';
  readonly message: string;
}

/**
 * The cross-field rules of one feature, with paths relative to the feature:
 * `kind` agrees with `source` (a crossing comes only from `OSM_NODE`), the geometry
 * type and the `id` prefix agree with the source, every required property is present
 * and no property foreign to the source is. A footway lists at least one OSM way.
 * Returns no issue for a feature whose `kind` and `source` disagree beyond the first.
 */
export function checkSidewalksFeature(feature: SidewalksFeature): FeatureIssue[] {
  const { properties, geometry, id } = feature;
  const rule = SIDEWALK_SOURCE_RULES[properties.source];
  if (rule === undefined) return [];
  if (rule.kind !== properties.kind) {
    return [
      {
        path: ['properties', 'source'],
        fieldCode: 'INVARIANT_VIOLATED',
        message: 'A crossing comes only from OSM_NODE, and a sidewalk never does.',
      },
    ];
  }
  const issues: FeatureIssue[] = [];
  if (geometry.type !== rule.geometry) {
    issues.push({
      path: ['geometry', 'type'],
      fieldCode: 'INVARIANT_VIOLATED',
      message: 'The geometry type does not match the feature kind.',
    });
  }
  if (!id.startsWith(rule.idPrefix)) {
    issues.push({
      path: ['id'],
      fieldCode: 'INVARIANT_VIOLATED',
      message: 'The feature ID prefix does not match its source.',
    });
  }
  for (const name of GOVERNED_PROPERTIES) {
    const present = properties[name] !== undefined;
    if (rule.required.includes(name)) {
      if (!present) {
        issues.push({ path: ['properties', name], fieldCode: 'REQUIRED', message: 'Required for this source.' });
      } else if (properties.source === 'OSM_FOOTWAY' && name === 'osmWayIds' && properties.osmWayIds?.length === 0) {
        issues.push({
          path: ['properties', name],
          fieldCode: 'TOO_FEW_ITEMS',
          message: 'A footway lists at least one OSM way.',
        });
      }
    } else if (present && !rule.optional.includes(name)) {
      issues.push({
        path: ['properties', name],
        fieldCode: 'INVARIANT_VIOLATED',
        message: 'Not allowed for this source.',
      });
    }
  }
  return issues;
}

/** The `sidewalks.geojson` document. */
export const SidewalksFeatureCollectionSchema = z
  .strictObject({
    type: z.literal('FeatureCollection'),
    schemaVersion: schemaVersionField('SidewalksFeatureCollection'),
    networkRevisionId: ID_SCHEMAS.net,
    /** Never read by SUMO, trajectories or metrics. Only `true` is valid. */
    visualOnly: z.literal(true),
    dataLabel: z.literal(DECORATIVE_SIDEWALKS),
    features: boundedArray(SidewalksFeatureSchema, 'MAX_SIDEWALK_FEATURES'),
  })
  .superRefine((value, ctx) => {
    value.features.forEach((feature, index) => {
      for (const issue of checkSidewalksFeature(feature)) {
        addRefinementIssue(
          ctx,
          ['features', index, ...issue.path],
          { fieldCode: issue.fieldCode },
          issue.message,
        );
      }
    });
  });
export type SidewalksFeatureCollection = z.infer<typeof SidewalksFeatureCollectionSchema>;
