// Contract prerequisite check (task 1.5, design X-01 to X-06). Lists every
// Contract, constant and code this spec needs from @simtj/contracts and fails
// naming each missing one with its gap ID. Must pass before task 11 starts.
// Nothing here redeclares a shape; it only checks that the export exists.
import * as contracts from '@simtj/contracts';
import { expect, it } from 'vitest';

type Gap = 'X-01' | 'X-02' | 'X-03' | 'X-04' | 'X-05' | 'X-06';
const exported = contracts as Readonly<Record<string, unknown>>;

// Exported names required by this spec, with the gap that requests each.
const REQUIRED_EXPORTS: readonly (readonly [name: string, gap: Gap])[] = [
  ['CreateStudyAreaRequestSchema', 'X-03'],
  ['CreateScenarioRequestSchema', 'X-03'],
  ['CreateMembershipRequestSchema', 'X-03'],
  ['ApproveCandidateRequestSchema', 'X-03'],
  ['FixtureBoundaryResponseSchema', 'X-03'],
  ['ZoneSetPointerSchema', 'X-03'],
  ['DemandPointerViewSchema', 'X-03'],
  ['PresignedArtifactSchema', 'X-03'],
  // Page and query contracts (limit, cursor, zoneSetRevisionId). Names assumed.
  ['PageQuerySchema', 'X-03'],
  ['PageResponseSchema', 'X-03'],
  ['ZoneSetQuerySchema', 'X-03'],
  ['FeatureIndexSchema', 'X-06'],
  ['IdMappingSchema', 'X-06'],
  ['ConversionSettingsSchema', 'X-06'],
  ['MAX_REQUEST_BODY_BYTES', 'X-04'],
  ['ProjectDeletionRecordSchema', 'X-03'],
  ['projectItemsPartitionValue', 'X-03'],
  ['mergeCandidateOperations', 'X-03'],
];

// Codes that must be members of a code list, with the list and the gap.
const REQUIRED_CODES: readonly (readonly [
  code: string,
  list: 'ERROR_CODES' | 'FIELD_ERROR_CODES',
  gap: Gap,
])[] = [
  ['ROLE_CONFLICT', 'ERROR_CODES', 'X-05'],
  ['ZONE_TOO_MANY_EDGES', 'FIELD_ERROR_CODES', 'X-01'],
  ['OUTSIDE_FIXTURE_BOUNDARY', 'FIELD_ERROR_CODES', 'X-01'],
  ['AREA_TOO_LARGE', 'FIELD_ERROR_CODES', 'X-01'],
];

// Required object fields on existing Contracts.
const REQUIRED_FIELDS: readonly (readonly [schema: string, field: string, gap: Gap])[] = [
  ['ScenarioSchema', 'networkRevisionId', 'X-02'],
  ['ScenarioSchema', 'createdBy', 'X-02'],
  ['AllowlistUserSchema', 'userStatus', 'X-05'],
];

function hasCode(list: string, code: string): boolean {
  const value = exported[list];
  if (Array.isArray(value)) return value.includes(code);
  if (typeof value === 'object' && value !== null) return code in value;
  return false;
}

function hasField(schema: string, field: string): boolean {
  const value = exported[schema] as { shape?: Record<string, unknown> } | undefined;
  return value?.shape !== undefined && field in value.shape;
}

it('every Contract, constant and code this spec needs exists in @simtj/contracts', () => {
  const missing: string[] = [];
  for (const [name, gap] of REQUIRED_EXPORTS) {
    if (exported[name] === undefined) missing.push(`${gap}: export ${name}`);
  }
  for (const [code, list, gap] of REQUIRED_CODES) {
    if (!hasCode(list, code)) missing.push(`${gap}: ${code} in ${list}`);
  }
  for (const [schema, field, gap] of REQUIRED_FIELDS) {
    if (!hasField(schema, field)) missing.push(`${gap}: ${schema}.${field}`);
  }
  expect(missing, `missing contract prerequisites:\n${missing.join('\n')}`).toEqual([]);
});
