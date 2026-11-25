// S3 object key builders and DynamoDB key values (Requirements 22, 24.42–24.44,
// 26.14–26.16; design "Key_Builder", DC-11, DC-13, DC-19). Pure functions: no
// I/O, no clock, no environment.
//
// Each S3 builder takes one object argument with named IDs and returns a key
// string assembled from a single template table, so the builders and `parseKey`
// (TS only, 22.6) can never diverge. Every argument is validated against its
// `ID_PATTERNS` entry (Requirement 19), and additionally rejected if it contains
// `/`, `..`, whitespace or a control character. `name` and `chunkIndex` have
// their own checks. A failure throws `KeyBuilderError` with `argument` set to the
// parameter name (22.4), never the rejected value.
//
// The template table contains no `latest`, date or other mutable segment (22.7);
// a test over the table enforces that.

import {
  TRANSIT_CATALOG_VERSION_PATTERN,
  TRANSIT_STOP_CATALOG_VERSION_PATTERN,
} from '../constants/transit-catalog.js';
import { ID_PATTERNS, type IdPrefix } from '../primitives/ids.js';

/** Thrown when a Key_Builder argument fails its pattern or the shared character rules (22.4). */
export class KeyBuilderError extends Error {
  /** The name of the offending argument. The rejected value is never included. */
  readonly argument: string;

  constructor(argument: string) {
    super(`invalid key-builder argument: ${argument}`);
    this.name = 'KeyBuilderError';
    this.argument = argument;
  }
}

// Shared character rule: an argument may not contain `/`, the sequence `..`,
// whitespace or a control character (22.4). Applied to every argument including
// `name`, on top of each argument's own pattern. `\s` covers whitespace; control
// characters (C0 range and DEL) are checked by code point to avoid a control
// character literal inside a regular expression.
const WHITESPACE = /\s/;

function isControlChar(code: number): boolean {
  return code <= 0x1f || code === 0x7f;
}

function hasForbiddenChars(value: string): boolean {
  if (value.includes('/') || value.includes('..') || WHITESPACE.test(value)) return true;
  for (let i = 0; i < value.length; i += 1) {
    if (isControlChar(value.charCodeAt(i))) return true;
  }
  return false;
}

/** Validate an ID-shaped argument against its prefix pattern and the character rules. */
function assertId(argument: string, value: string, prefix: IdPrefix): void {
  if (typeof value !== 'string' || hasForbiddenChars(value) || !ID_PATTERNS[prefix].test(value)) {
    throw new KeyBuilderError(argument);
  }
}

// `v` followed by exactly 6 digits, and never `v000000` (19.2, RF-27). Kept local
// so key building does not depend on the refinement schema at runtime.
const SCENARIO_VERSION_ID_PATTERN = /^v[0-9]{6}$/;

function assertScenarioVersionId(argument: string, value: string): void {
  if (
    typeof value !== 'string' ||
    hasForbiddenChars(value) ||
    !SCENARIO_VERSION_ID_PATTERN.test(value) ||
    value === 'v000000'
  ) {
    throw new KeyBuilderError(argument);
  }
}

// A transit catalog version: `transit-catalog-` + 12 lowercase hex digits (DC-47).
function assertCatalogVersion(argument: string, value: string): void {
  if (
    typeof value !== 'string' ||
    hasForbiddenChars(value) ||
    !TRANSIT_CATALOG_VERSION_PATTERN.test(value)
  ) {
    throw new KeyBuilderError(argument);
  }
}

// A transit stop catalog version: `transit-stops-` + 12 lowercase hex digits (DC-48).
function assertStopCatalogVersion(argument: string, value: string): void {
  if (
    typeof value !== 'string' ||
    hasForbiddenChars(value) ||
    !TRANSIT_STOP_CATALOG_VERSION_PATTERN.test(value)
  ) {
    throw new KeyBuilderError(argument);
  }
}
// A run input object name: `^[a-z0-9][a-z0-9._-]{0,127}$`, and no `..` (design
// "Key_Builder"). The character rules forbid `..`, whitespace, control characters
// and `/`, so a traversal or a nested path cannot slip through.
const RUN_INPUT_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/;

function assertRunInputName(value: string): void {
  if (typeof value !== 'string' || hasForbiddenChars(value) || !RUN_INPUT_NAME_PATTERN.test(value)) {
    throw new KeyBuilderError('name');
  }
}

// A run output object name (runOutputKey): the run input name rule, and not one of the
// names that have their own builder: `manifest.json`, `metrics.json` or `trajectories-*`.
// Keeps one key per object, so `parseKey` is unambiguous.
const RESERVED_OUTPUT_NAMES: ReadonlySet<string> = new Set(['manifest.json', 'metrics.json']);
const RESERVED_OUTPUT_PREFIX = 'trajectories-';
// `signal-states-NNNN.json.gz` has its own builder (`signalStateChunkKey`, DC-44).
const RESERVED_SIGNAL_STATE_NAME = /^signal-states-[0-9]{4}\.json\.gz$/;
function isValidOutputName(value: string): boolean {
  return (
    typeof value === 'string' &&
    !hasForbiddenChars(value) &&
    RUN_INPUT_NAME_PATTERN.test(value) &&
    !RESERVED_OUTPUT_NAMES.has(value) &&
    !value.startsWith(RESERVED_OUTPUT_PREFIX) &&
    !RESERVED_SIGNAL_STATE_NAME.test(value)
  );
}
function assertRunOutputName(value: string): void {
  if (!isValidOutputName(value)) throw new KeyBuilderError('name');
}
// A trajectory chunk index: an integer 1..9999 (22.3). Formatted as 4 zero-padded
// digits. 0 and 10000 are rejected.
const MIN_CHUNK_INDEX = 1;
const MAX_CHUNK_INDEX = 9999;

function formatChunkIndex(value: number): string {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < MIN_CHUNK_INDEX ||
    value > MAX_CHUNK_INDEX
  ) {
    throw new KeyBuilderError('chunkIndex');
  }
  return String(value).padStart(4, '0');
}

// --- Argument groups --------------------------------------------------------

export interface ProjectArgs {
  projectId: string;
}
export interface NetworkRevisionArgs extends ProjectArgs {
  areaId: string;
  networkRevisionId: string;
}
export interface ScenarioVersionArgs extends ProjectArgs {
  scenarioId: string;
  scenarioVersionId: string;
}
export interface RunArgs extends ProjectArgs {
  runId: string;
}
export interface RunInputArgs extends RunArgs {
  name: string;
}
export interface RunTrajectoryArgs extends RunArgs {
  chunkIndex: number;
}
export interface AiResultArgs extends ProjectArgs {
  requestId: string;
}
export interface EvaluationReportArgs extends ProjectArgs {
  reportId: string;
}
export interface DemandRevisionArgs extends ProjectArgs {
  demandRevisionId: string;
}
export interface DemandBuildArgs extends ProjectArgs {
  demandBuildId: string;
}
export interface ZoneSetArgs extends ProjectArgs {
  areaId: string;
  zoneSetRevisionId: string;
}
/** Citywide transit catalog keys are not project-scoped (DC-47). */
export interface TransitCatalogArgs {
  catalogVersion: string;
}
/** Citywide transit stop catalog keys are not project-scoped (DC-48). */
export interface TransitStopCatalogArgs {
  stopCatalogVersion: string;
}
export interface ComparisonArgs extends ProjectArgs {
  comparisonId: string;
}

// --- Template table ---------------------------------------------------------
//
// Each S3 key kind has one template. A template is an ordered list of segments;
// a segment is either a literal string or a parameter `{ param, prefix }` whose
// value is validated and substituted. `scenarioVersionId` and the run input
// `name` and `chunkIndex` are special-cased (not `ID_PATTERNS`-shaped), so they
// carry a `kind` other than `id`. The builders and `parseKey` are both derived
// from this table.

type TemplateSegment =
  | { readonly literal: string }
  | { readonly param: string; readonly kind: 'id'; readonly prefix: IdPrefix }
  | { readonly param: string; readonly kind: 'scenarioVersionId' }
  | { readonly param: string; readonly kind: 'catalogVersion' }
  | { readonly param: string; readonly kind: 'stopCatalogVersion' }
  | { readonly param: string; readonly kind: 'name' }
  | { readonly param: string; readonly kind: 'outputName' }
  | { readonly param: string; readonly kind: 'chunkIndex' };

function lit(literal: string): TemplateSegment {
  return { literal };
}
function id(param: string, prefix: IdPrefix): TemplateSegment {
  return { param, kind: 'id', prefix };
}
function scenarioVersion(param: string): TemplateSegment {
  return { param, kind: 'scenarioVersionId' };
}

const PROJECT = lit('projects/');

/** The names of the S3 key kinds `parseKey` can return. */
export type S3KeyKind =
  | 'networkBoundary'
  | 'networkSourceOsm'
  | 'networkRoads'
  | 'networkNetXml'
  | 'networkManifest'
  | 'networkConversionSettings'
  | 'networkIdMapping'
  | 'networkIdIndex'
  | 'networkFeatureIndex'
  | 'networkSidewalks'
  | 'networkGeometry'
  | 'scenarioInterventions'
  | 'scenarioManifest'
  | 'runInput'
  | 'runMetrics'
  | 'runResultManifest'
  | 'runTrajectory'
  | 'runSignalState'
  | 'runOutput'
  | 'aiResult'
  | 'evaluationReport'
  | 'demandManifest'
  | 'demandOdInputs'
  | 'demandVtypes'
  | 'demandTrips'
  | 'demandRoutes'
  | 'demandBuildInputs'
  | 'zoneSetGeojson'
  | 'zoneSetTaz'
  | 'zoneSetManifest'
  | 'comparisonResult'
  | 'transitCatalogManifest'
  | 'transitCatalogRoutesDisplay'
  | 'transitCatalogTerminalsDisplay'
  | 'transitCatalogOriginalRoutes'
  | 'transitStopCatalogManifest'
  | 'transitStopCatalogStops';

/** The S3 key kinds of the citywide transit catalog (not project-scoped). */
export type TransitCatalogKeyKind = Extract<
  S3KeyKind,
  | 'transitCatalogManifest'
  | 'transitCatalogRoutesDisplay'
  | 'transitCatalogTerminalsDisplay'
  | 'transitCatalogOriginalRoutes'
>;
/** The S3 key kinds of the citywide transit stop catalog (DC-48). */
export type TransitStopCatalogKeyKind = Extract<
  S3KeyKind,
  'transitStopCatalogManifest' | 'transitStopCatalogStops'
>;
const TRANSIT_STOP_CATALOG_PREFIX: readonly TemplateSegment[] = [
  lit('transit/stop-catalogs/'),
  { param: 'stopCatalogVersion', kind: 'stopCatalogVersion' },
  lit('/'),
];

const TRANSIT_CATALOG_PREFIX: readonly TemplateSegment[] = [
  lit('transit/catalogs/'),
  { param: 'catalogVersion', kind: 'catalogVersion' },
  lit('/'),
];

const NETWORK_PREFIX: readonly TemplateSegment[] = [
  PROJECT,
  id('projectId', 'prj'),
  lit('/areas/'),
  id('areaId', 'area'),
  lit('/revisions/'),
  id('networkRevisionId', 'net'),
  lit('/'),
];

const SCENARIO_VERSION_PREFIX: readonly TemplateSegment[] = [
  PROJECT,
  id('projectId', 'prj'),
  lit('/scenarios/'),
  id('scenarioId', 'scn'),
  lit('/versions/'),
  scenarioVersion('scenarioVersionId'),
  lit('/'),
];

const RUN_PREFIX: readonly TemplateSegment[] = [
  PROJECT,
  id('projectId', 'prj'),
  lit('/runs/'),
  id('runId', 'run'),
  lit('/'),
];

const DEMAND_PREFIX: readonly TemplateSegment[] = [
  PROJECT,
  id('projectId', 'prj'),
  lit('/demand/'),
  id('demandRevisionId', 'demand'),
  lit('/'),
];

const ZONE_SET_PREFIX: readonly TemplateSegment[] = [
  PROJECT,
  id('projectId', 'prj'),
  lit('/areas/'),
  id('areaId', 'area'),
  lit('/zone-sets/'),
  id('zoneSetRevisionId', 'zones'),
  lit('/'),
];

/** One template per S3 key kind, keyed by kind. The single source for builders and `parseKey`. */
export const KEY_TEMPLATES: Readonly<Record<S3KeyKind, readonly TemplateSegment[]>> = Object.freeze({
  networkBoundary: [...NETWORK_PREFIX, lit('boundary.geojson')],
  networkSourceOsm: [...NETWORK_PREFIX, lit('source.osm.xml')],
  networkRoads: [...NETWORK_PREFIX, lit('roads.geojson')],
  networkNetXml: [...NETWORK_PREFIX, lit('network.net.xml')],
  networkManifest: [...NETWORK_PREFIX, lit('manifest.json')],
  networkConversionSettings: [...NETWORK_PREFIX, lit('conversion-settings.json')],
  networkIdMapping: [...NETWORK_PREFIX, lit('id-mapping.json')],
  networkIdIndex: [...NETWORK_PREFIX, lit('network-id-index.json')],
  networkFeatureIndex: [...NETWORK_PREFIX, lit('feature-index.json')],
  networkSidewalks: [...NETWORK_PREFIX, lit('sidewalks.geojson')],
  networkGeometry: [...NETWORK_PREFIX, lit('network-geometry.json')],
  scenarioInterventions: [...SCENARIO_VERSION_PREFIX, lit('interventions.json')],
  scenarioManifest: [...SCENARIO_VERSION_PREFIX, lit('scenario-manifest.json')],
  runInput: [...RUN_PREFIX, lit('inputs/'), { param: 'name', kind: 'name' }],
  runMetrics: [...RUN_PREFIX, lit('outputs/metrics.json')],
  runResultManifest: [...RUN_PREFIX, lit('outputs/manifest.json')],
  runTrajectory: [
    ...RUN_PREFIX,
    lit('outputs/trajectories-'),
    { param: 'chunkIndex', kind: 'chunkIndex' },
    lit('.json.gz'),
  ],
  runSignalState: [
    ...RUN_PREFIX,
    lit('outputs/signal-states-'),
    { param: 'chunkIndex', kind: 'chunkIndex' },
    lit('.json.gz'),
  ],
  // After the three fixed-name output kinds: `parseKey` tries templates in order, and
  // `outputName` rejects their names, so the match is unambiguous.
  runOutput: [...RUN_PREFIX, lit('outputs/'), { param: 'name', kind: 'outputName' }],
  aiResult: [PROJECT, id('projectId', 'prj'), lit('/ai/'), id('requestId', 'req'), lit('/result.json')],
  // `evaluations` is not a `req-` ID, so this key can never match `aiResult` (DC-37).
  evaluationReport: [
    PROJECT,
    id('projectId', 'prj'),
    lit('/ai/evaluations/'),
    id('reportId', 'rep'),
    lit('/report.json'),
  ],
  demandManifest: [...DEMAND_PREFIX, lit('manifest.json')],
  demandOdInputs: [...DEMAND_PREFIX, lit('od-inputs.json')],
  demandVtypes: [...DEMAND_PREFIX, lit('vtypes.add.xml')],
  demandTrips: [...DEMAND_PREFIX, lit('trips.trips.xml')],
  demandRoutes: [...DEMAND_PREFIX, lit('routes.rou.xml')],
  demandBuildInputs: [
    PROJECT,
    id('projectId', 'prj'),
    lit('/demand-builds/'),
    id('demandBuildId', 'dbuild'),
    lit('/inputs.json'),
  ],
  zoneSetGeojson: [...ZONE_SET_PREFIX, lit('zones.geojson')],
  zoneSetTaz: [...ZONE_SET_PREFIX, lit('zones.taz.xml')],
  zoneSetManifest: [...ZONE_SET_PREFIX, lit('manifest.json')],
  comparisonResult: [
    PROJECT,
    id('projectId', 'prj'),
    lit('/comparisons/'),
    id('comparisonId', 'cmp'),
    lit('/result.json'),
  ],
  transitCatalogManifest: [...TRANSIT_CATALOG_PREFIX, lit('manifest.json')],
  transitCatalogRoutesDisplay: [...TRANSIT_CATALOG_PREFIX, lit('display/routes.geojson')],
  transitCatalogTerminalsDisplay: [...TRANSIT_CATALOG_PREFIX, lit('display/terminals.geojson')],
  transitCatalogOriginalRoutes: [...TRANSIT_CATALOG_PREFIX, lit('original/routes.geojson')],
  transitStopCatalogManifest: [...TRANSIT_STOP_CATALOG_PREFIX, lit('manifest.json')],
  transitStopCatalogStops: [...TRANSIT_STOP_CATALOG_PREFIX, lit('stops.geojson')],
});

/**
 * The Report_Artifact of one evaluation (DC-34, DC-37): `projects/{projectId}/ai/evaluations/{reportId}/report.json`.
 * An `S3KeyKind` since DC-37; this export is kept as an alias of `KEY_TEMPLATES.evaluationReport`.
 */
export const EVALUATION_REPORT_KEY_TEMPLATE: readonly TemplateSegment[] =
  KEY_TEMPLATES.evaluationReport;
/** Build a key from its template, validating and substituting each parameter from `args`. */
function buildKey(kind: S3KeyKind, args: object): string {
  return buildFromTemplate(KEY_TEMPLATES[kind], args);
}

function buildFromTemplate(template: readonly TemplateSegment[], args: object): string {
  const record = args as Record<string, unknown>;
  let key = '';
  for (const segment of template) {
    if ('literal' in segment) {
      key += segment.literal;
      continue;
    }
    const value = record[segment.param];
    switch (segment.kind) {
      case 'id':
        assertId(segment.param, value as string, segment.prefix);
        key += value as string;
        break;
      case 'scenarioVersionId':
        assertScenarioVersionId(segment.param, value as string);
        key += value as string;
        break;
      case 'catalogVersion':
        assertCatalogVersion(segment.param, value as string);
        key += value as string;
        break;
      case 'stopCatalogVersion':
        assertStopCatalogVersion(segment.param, value as string);
        key += value as string;
        break;
      case 'name':
        assertRunInputName(value as string);
        key += value as string;
        break;
      case 'outputName':
        assertRunOutputName(value as string);
        key += value as string;
        break;
      case 'chunkIndex':
        key += formatChunkIndex(value as number);
        break;
    }
  }
  return key;
}

// --- S3 builders ------------------------------------------------------------

export function networkBoundaryKey(args: NetworkRevisionArgs): string {
  return buildKey('networkBoundary', args);
}
export function networkSourceOsmKey(args: NetworkRevisionArgs): string {
  return buildKey('networkSourceOsm', args);
}
export function networkRoadsKey(args: NetworkRevisionArgs): string {
  return buildKey('networkRoads', args);
}
export function networkNetXmlKey(args: NetworkRevisionArgs): string {
  return buildKey('networkNetXml', args);
}
export function networkManifestKey(args: NetworkRevisionArgs): string {
  return buildKey('networkManifest', args);
}
export function networkConversionSettingsKey(args: NetworkRevisionArgs): string {
  return buildKey('networkConversionSettings', args);
}
export function networkIdMappingKey(args: NetworkRevisionArgs): string {
  return buildKey('networkIdMapping', args);
}
export function networkIdIndexKey(args: NetworkRevisionArgs): string {
  return buildKey('networkIdIndex', args);
}
export function networkFeatureIndexKey(args: NetworkRevisionArgs): string {
  return buildKey('networkFeatureIndex', args);
}
export function networkSidewalksKey(args: NetworkRevisionArgs): string {
  return buildKey('networkSidewalks', args);
}

export function networkGeometryKey(args: NetworkRevisionArgs): string {
  return buildKey('networkGeometry', args);
}
export function scenarioInterventionsKey(args: ScenarioVersionArgs): string {
  return buildKey('scenarioInterventions', args);
}
export function scenarioManifestKey(args: ScenarioVersionArgs): string {
  return buildKey('scenarioManifest', args);
}

export function runInputKey(args: RunInputArgs): string {
  return buildKey('runInput', args);
}
/** `projects/{projectId}/runs/{runId}/outputs/{name}`; `name` must not be a reserved output name. */
export function runOutputKey(args: RunInputArgs): string {
  return buildKey('runOutput', args);
}
export function runMetricsKey(args: RunArgs): string {
  return buildKey('runMetrics', args);
}
export function runResultManifestKey(args: RunArgs): string {
  return buildKey('runResultManifest', args);
}
export function runTrajectoryKey(args: RunTrajectoryArgs): string {
  return buildKey('runTrajectory', args);
}

/** `projects/{projectId}/runs/{runId}/outputs/signal-states-{NNNN}.json.gz`, `chunkIndex` 1..9999 (DC-44). */
export function signalStateChunkKey(args: RunTrajectoryArgs): string {
  return buildKey('runSignalState', args);
}
export function aiResultKey(args: AiResultArgs): string {
  return buildKey('aiResult', args);
}

export function evaluationReportKey(args: EvaluationReportArgs): string {
  return buildKey('evaluationReport', args);
}

export function demandManifestKey(args: DemandRevisionArgs): string {
  return buildKey('demandManifest', args);
}
export function demandOdInputsKey(args: DemandRevisionArgs): string {
  return buildKey('demandOdInputs', args);
}
export function demandVtypesKey(args: DemandRevisionArgs): string {
  return buildKey('demandVtypes', args);
}
export function demandTripsKey(args: DemandRevisionArgs): string {
  return buildKey('demandTrips', args);
}
export function demandRoutesKey(args: DemandRevisionArgs): string {
  return buildKey('demandRoutes', args);
}
export function demandBuildInputsKey(args: DemandBuildArgs): string {
  return buildKey('demandBuildInputs', args);
}

export function zoneSetGeojsonKey(args: ZoneSetArgs): string {
  return buildKey('zoneSetGeojson', args);
}
export function zoneSetTazKey(args: ZoneSetArgs): string {
  return buildKey('zoneSetTaz', args);
}
export function zoneSetManifestKey(args: ZoneSetArgs): string {
  return buildKey('zoneSetManifest', args);
}

export function comparisonResultKey(args: ComparisonArgs): string {
  return buildKey('comparisonResult', args);
}

/** `transit/catalogs/{catalogVersion}/manifest.json` (DC-47). */
export function transitCatalogManifestKey(args: TransitCatalogArgs): string {
  return buildKey('transitCatalogManifest', args);
}
/** `transit/catalogs/{catalogVersion}/display/routes.geojson` (DC-47). */
export function transitCatalogRoutesDisplayKey(args: TransitCatalogArgs): string {
  return buildKey('transitCatalogRoutesDisplay', args);
}
/** `transit/catalogs/{catalogVersion}/display/terminals.geojson` (DC-47). */
export function transitCatalogTerminalsDisplayKey(args: TransitCatalogArgs): string {
  return buildKey('transitCatalogTerminalsDisplay', args);
}
/** `transit/catalogs/{catalogVersion}/original/routes.geojson` (DC-48). */
export function transitCatalogOriginalRoutesKey(args: TransitCatalogArgs): string {
  return buildKey('transitCatalogOriginalRoutes', args);
}
/** `transit/stop-catalogs/{stopCatalogVersion}/manifest.json` (DC-48). */
export function transitStopCatalogManifestKey(args: TransitStopCatalogArgs): string {
  return buildKey('transitStopCatalogManifest', args);
}
/** `transit/stop-catalogs/{stopCatalogVersion}/stops.geojson` (DC-48). */
export function transitStopCatalogStopsKey(args: TransitStopCatalogArgs): string {
  return buildKey('transitStopCatalogStops', args);
}
/** Kind-driven builder: `transitStopCatalogKey('transitStopCatalogStops', { stopCatalogVersion })` (DC-48). */
export function transitStopCatalogKey(
  kind: TransitStopCatalogKeyKind,
  args: TransitStopCatalogArgs,
): string {
  if (!(kind in TRANSIT_STOP_CATALOG_KINDS)) throw new KeyBuilderError('kind');
  return buildKey(kind, args);
}
const TRANSIT_STOP_CATALOG_KINDS: Readonly<Record<TransitStopCatalogKeyKind, true>> = {
  transitStopCatalogManifest: true,
  transitStopCatalogStops: true,
};
/** Kind-driven builder: `transitCatalogKey('transitCatalogManifest', { catalogVersion })` (DC-47). */
export function transitCatalogKey(kind: TransitCatalogKeyKind, args: TransitCatalogArgs): string {
  if (!(kind in TRANSIT_CATALOG_KINDS)) throw new KeyBuilderError('kind');
  return buildKey(kind, args);
}
const TRANSIT_CATALOG_KINDS: Readonly<Record<TransitCatalogKeyKind, true>> = {
  transitCatalogManifest: true,
  transitCatalogRoutesDisplay: true,
  transitCatalogTerminalsDisplay: true,
  transitCatalogOriginalRoutes: true,
};

// --- DynamoDB key values (Requirement 26, DC-19) ----------------------------
//
// Same module, same argument checks and same `KeyBuilderError`, different return
// type. `projectId` never contains `#` (its `prj-` pattern allows only
// `[a-z0-9-]`), so stripping a fixed prefix returns the original ID, and two
// different IDs never collide even when one is a string prefix of the other
// (26.17).

export const PROJECT_DELETION_PK_PREFIX = 'PROJECTDELETION#' as const;
export const PROJECT_DELETION_SK = 'META' as const;
export const PROJECT_ITEMS_PK_PREFIX = 'PROJECTITEMS#' as const;
/**
 * The attribute that holds the Project_Items_Partition_Value on every project-owned
 * item and is the partition key of the ProjectItemsIndex GSI (CR-13, DC-31). The
 * index itself is defined by `infrastructure-security`; the attribute name is fixed
 * here so the API, the comparison service and the geospatial jobs write the same one.
 */
export const PROJECT_ITEMS_PK_ATTRIBUTE = 'ProjectItemsPK' as const;

export interface ProjectDeletionRecordDynamoKey {
  readonly PK: string;
  readonly SK: typeof PROJECT_DELETION_SK;
}

/** `{ PK: 'PROJECTDELETION#<projectId>', SK: 'META' }` (26.14). */
export function projectDeletionRecordKey(args: ProjectArgs): ProjectDeletionRecordDynamoKey {
  assertId('projectId', args.projectId, 'prj');
  return { PK: `${PROJECT_DELETION_PK_PREFIX}${args.projectId}`, SK: PROJECT_DELETION_SK };
}

/** The Project_Items_Partition_Value `PROJECTITEMS#<projectId>` (26.15). */
export function projectItemsPartitionValue(args: ProjectArgs): string {
  assertId('projectId', args.projectId, 'prj');
  return `${PROJECT_ITEMS_PK_PREFIX}${args.projectId}`;
}

// --- parseKey (TS only, 22.6, DC-19) ----------------------------------------
//
// Inverts every S3 builder. It is built from the same `KEY_TEMPLATES`, so it
// cannot drift from the builders, and it covers S3 keys only (22.6 inverts S3
// keys; the DynamoDB values are not part of it). A parameter captures a maximal
// run of characters that excludes `/`, so a captured value can never span a
// literal `/` separator.

export interface ParsedKey {
  readonly kind: S3KeyKind;
  readonly args: Readonly<Record<string, string>>;
}

/** The regex capture class for each parameter kind: no `/`, matching the builders' character rule. */
function paramCapturePattern(segment: Extract<TemplateSegment, { param: string }>): string {
  switch (segment.kind) {
    case 'chunkIndex':
      return '([0-9]{4})';
    default:
      // ID, scenarioVersionId and run-input name all exclude `/`. Validation on
      // the matched args below enforces the exact per-parameter pattern.
      return '([^/]+)';
  }
}

function escapeRegexLiteral(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface CompiledTemplate {
  readonly kind: S3KeyKind;
  readonly regex: RegExp;
  readonly params: readonly Extract<TemplateSegment, { param: string }>[];
}

function compileTemplate(kind: S3KeyKind): CompiledTemplate {
  let source = '^';
  const params: Extract<TemplateSegment, { param: string }>[] = [];
  for (const segment of KEY_TEMPLATES[kind]) {
    if ('literal' in segment) {
      source += escapeRegexLiteral(segment.literal);
    } else {
      source += paramCapturePattern(segment);
      params.push(segment);
    }
  }
  source += '$';
  return { kind, regex: new RegExp(source), params };
}

const COMPILED_TEMPLATES: readonly CompiledTemplate[] = (
  Object.keys(KEY_TEMPLATES) as S3KeyKind[]
).map(compileTemplate);

/** Re-validate a captured parameter with the same rules the builder applied. */
function isValidCapturedParam(
  segment: Extract<TemplateSegment, { param: string }>,
  value: string,
): boolean {
  switch (segment.kind) {
    case 'id':
      return !hasForbiddenChars(value) && ID_PATTERNS[segment.prefix].test(value);
    case 'scenarioVersionId':
      return (
        !hasForbiddenChars(value) && SCENARIO_VERSION_ID_PATTERN.test(value) && value !== 'v000000'
      );
    case 'catalogVersion':
      return !hasForbiddenChars(value) && TRANSIT_CATALOG_VERSION_PATTERN.test(value);
    case 'stopCatalogVersion':
      return !hasForbiddenChars(value) && TRANSIT_STOP_CATALOG_VERSION_PATTERN.test(value);
    case 'name':
      return !hasForbiddenChars(value) && RUN_INPUT_NAME_PATTERN.test(value);
    case 'outputName':
      return isValidOutputName(value);
    case 'chunkIndex': {
      const n = Number(value);
      return Number.isInteger(n) && n >= MIN_CHUNK_INDEX && n <= MAX_CHUNK_INDEX;
    }
  }
}

/**
 * Parse an S3 key produced by the Key_Builder back into its kind and arguments
 * (22.6, DC-19). Returns `null` for any key that no builder could have
 * produced. For a trajectory key the `chunkIndex` is returned as the matched
 * 4-digit numeral in its canonical key form, so re-building from `parseKey`
 * output requires converting it to a number; every other arg round-trips as-is.
 */
export function parseKey(key: string): ParsedKey | null {
  if (typeof key !== 'string') return null;
  for (const template of COMPILED_TEMPLATES) {
    const match = template.regex.exec(key);
    if (!match) continue;
    const args: Record<string, string> = {};
    let ok = true;
    for (const [i, segment] of template.params.entries()) {
      const value = match[i + 1];
      if (value === undefined || !isValidCapturedParam(segment, value)) {
        ok = false;
        break;
      }
      args[segment.param] = value;
    }
    if (ok) return { kind: template.kind, args };
  }
  return null;
}
