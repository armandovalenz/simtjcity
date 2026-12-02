// schemaVersion and the compatibility policy (Requirement 18, design DC-9).
// Only document contracts carry `schemaVersion`. A reader accepts a document
// with the same MAJOR and a MINOR lower than or equal to its own.

import type { z } from 'zod';
import { boundedString } from './bounded.js';

/** Contracts written to S3 or DynamoDB, or published to MQTT (design "Contract registry"). */
export const DOCUMENT_CONTRACT_NAMES = [
  'Project',
  'StudyArea',
  'NetworkRevisionManifest',
  'NetworkIdIndex',
  'DemandRevisionManifest',
  'Scenario',
  'ScenarioVersion',
  'PatchSet',
  'Run',
  'ResultManifest',
  'RunMetrics',
  'RunEvent',
  'TrajectoryChunk',
  'ComparisonResult',
  'PlanningProposal',
  'EvaluationReport',
  'ProjectMembership',
  'ZoneSet',
  'ZoneSetManifest',
  'DemandRequest',
  'DemandOdInputs',
  'DemandPointer',
  'DemandBuild',
  'ProjectDeletionRecord',
  'ZoneSetPointer',
  'ConversionSettings',
  'IdMapping',
  'FeatureIndex',
  'RunInputManifest',
  'CandidateIdMap',
  'UnroutableTrips',
  'RunnerFailureReport',
  'EdgeMetrics',
  'SidewalksFeatureCollection',
  'NetworkGeometry',
  'DefaultDemandInputs',
  'SignalStateChunk',
  'TransitStopCatalogManifest',
  'TransitStopCatalogStops',
  'Recommendation',
] as const;

export type DocumentContractName = (typeof DOCUMENT_CONTRACT_NAMES)[number];

export type SemVer = `${number}.${number}.${number}`;

/** `MAJOR.MINOR.PATCH` with no leading zeros. Portable constructs only. */
export const SEMVER_PATTERN = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

const INITIAL_SCHEMA_VERSION: SemVer = '1.0.0';

/**
 * Contracts whose current version is above 1.0.0, with the reason in `CHANGELOG.md`.
 * `NetworkRevisionManifest` 1.1.0 adds the optional `sidewalks` artifact role (DC-46).
 * `ConversionSettings` and `IdMapping` 1.1.0 add the transit stop catalog provenance (DC-48).
 * `PlanningProposal` 1.1.0 adds `origin` and makes `goal` optional for Helper proposals (DC-55).
 * `PlanningProposal` 1.2.0 adds optional candidate `targets` and optional `sourceRequestId`
 * (spin-agent-delegation).
 * `EvaluationReport` 1.1.0 adds optional `recommendationTargets` (spin-agent-delegation).
 * `PatchSet` 1.1.0 adds the `ADD_TRAFFIC_SIGNAL` and `REMOVE_TRAFFIC_SIGNAL` operation types (DC-56).
 */
const SCHEMA_VERSION_OVERRIDES: Readonly<Partial<Record<DocumentContractName, SemVer>>> =
  Object.freeze({
    NetworkRevisionManifest: '1.1.0',
    ConversionSettings: '1.1.0',
    IdMapping: '1.1.0',
    PlanningProposal: '1.2.0',
    EvaluationReport: '1.1.0',
    PatchSet: '1.1.0',
  });
/** Current reader version per document contract; every contract starts at 1.0.0 (18.1, 18.2). */
export const CURRENT_SCHEMA_VERSION: Readonly<Record<DocumentContractName, SemVer>> = Object.freeze(
  Object.fromEntries(
    DOCUMENT_CONTRACT_NAMES.map((name) => [
      name,
      SCHEMA_VERSION_OVERRIDES[name] ?? INITIAL_SCHEMA_VERSION,
    ]),
  ) as Record<DocumentContractName, SemVer>,
);

interface ParsedSemVer {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

function parseSemVer(version: string): ParsedSemVer | null {
  const match = SEMVER_PATTERN.exec(version);
  if (match === null) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

/**
 * True when a document at `docVersion` is readable by a reader at
 * `readerVersion`: same MAJOR and MINOR lower than or equal (18.3, 18.4).
 * A malformed version is never readable.
 */
export function isReadable(docVersion: string, readerVersion: string): boolean {
  const doc = parseSemVer(docVersion);
  const reader = parseSemVer(readerVersion);
  if (doc === null || reader === null) return false;
  return doc.major === reader.major && doc.minor <= reader.minor;
}

/**
 * Pattern accepting exactly the versions readable by `readerVersion`, for
 * example `^1\.0\.(0|[1-9][0-9]*)$` for 1.0.x and `^1\.(0|1|2)\.(0|[1-9][0-9]*)$`
 * for 1.2.x. It goes into JSON Schema, so Pydantic enforces the same rule.
 */
export function readerVersionPattern(readerVersion: SemVer): RegExp {
  const reader = parseSemVer(readerVersion);
  if (reader === null) throw new RangeError('invalid reader version');
  const minors = Array.from({ length: reader.minor + 1 }, (_, i) => String(i));
  const minorPart = minors.length === 1 ? String(reader.minor) : `(${minors.join('|')})`;
  return new RegExp(`^${String(reader.major)}\\.${minorPart}\\.(0|[1-9][0-9]*)$`);
}

/** The `schemaVersion` field of a document contract, built from its current version. */
export function schemaVersionField(contract: DocumentContractName): z.ZodString {
  return boundedString('MAX_VERSION_STRING_LENGTH', {
    pattern: readerVersionPattern(CURRENT_SCHEMA_VERSION[contract]),
  });
}
