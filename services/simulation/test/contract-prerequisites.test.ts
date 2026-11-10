// Prerequisite test (task 1.2): every Contract, constant, code and function that the
// simulation-lifecycle spec needs from @simtj/contracts.
//
// KNOWN BLOCKER BY DESIGN: this test fails, naming each missing item with its gap ID
// (X-01, A-03, A-11, A-13), until contracts-agent lands the additions in
// packages/contracts. Nothing here defines a local substitute. It must pass before
// task 2 starts.
import * as contracts from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

type Gap = 'X-01' | 'A-03' | 'A-11' | 'A-13';

const ns = contracts as unknown as Record<string, unknown>;
const registry = contracts.CONTRACTS as unknown as Record<
  string,
  { schema: z.ZodType } | undefined
>;

interface JsonSchemaNode {
  properties?: Record<string, JsonSchemaNode>;
  anyOf?: JsonSchemaNode[];
  oneOf?: JsonSchemaNode[];
  allOf?: JsonSchemaNode[];
  items?: JsonSchemaNode;
  additionalProperties?: JsonSchemaNode | boolean;
}

/** Property sub-schemas named `key` anywhere directly under `node` (through unions). */
function childrenNamed(node: JsonSchemaNode, key: string): JsonSchemaNode[] {
  const out: JsonSchemaNode[] = [];
  const stack: JsonSchemaNode[] = [node];
  while (stack.length > 0) {
    const current = stack.pop() as JsonSchemaNode;
    const hit = current.properties?.[key];
    if (hit !== undefined) out.push(hit);
    stack.push(...(current.anyOf ?? []), ...(current.oneOf ?? []), ...(current.allOf ?? []));
  }
  return out;
}

function hasFieldPath(contract: string, path: string): boolean {
  const entry = registry[contract];
  if (entry === undefined) return false;
  const root = z.toJSONSchema(entry.schema, {
    io: 'input',
    unrepresentable: 'any',
  }) as JsonSchemaNode;
  let level: JsonSchemaNode[] = [root];
  for (const segment of path.split('.')) {
    level = level.flatMap((node) => childrenNamed(node, segment));
    if (level.length === 0) return false;
  }
  return true;
}

interface Check {
  readonly label: string;
  readonly gap: Gap;
  readonly present: () => boolean;
}

const contract = (name: string, gap: Gap): Check => ({
  label: `Contract ${name}`,
  gap,
  present: () => registry[name] !== undefined,
});
const field = (name: string, path: string, gap: Gap): Check => ({
  label: `${name}.${path}`,
  gap,
  present: () => hasFieldPath(name, path),
});
const exported = (name: string, gap: Gap): Check => ({
  label: `export ${name}`,
  gap,
  present: () => ns[name] !== undefined,
});
const errorCode = (code: string, gap: Gap): Check => ({
  label: `error code ${code}`,
  gap,
  present: () => code in (ns['ERROR_CODE_TABLE'] as Record<string, unknown>),
});

const CHECKS: readonly Check[] = [
  field('CreateRunRequest', 'telemetry', 'X-01'),
  field('Run', 'createdBy', 'A-11'),
  field('Run', 'measurements', 'A-03'),
  field('Run', 'resultManifestChecksum', 'A-03'),
  field('Run', 'cancelRequestedAt', 'A-03'),
  field('ResultManifest', 'sumoConfigChecksum', 'A-03'),
  field('ResultManifest', 'routability.byVehicleClass', 'A-13'),
  field('ResultManifest', 'teleportCount', 'A-03'),
  field('ResultManifest', 'vehicleCounts', 'A-03'),
  field('ResultManifest', 'stageTimings', 'A-03'),
  field('ResultManifest', 'candidateIdMapKey', 'A-03'),
  contract('RunInputManifest', 'X-01'),
  contract('CandidateIdMap', 'X-01'),
  contract('UnroutableTrips', 'X-01'),
  contract('RunnerFailureReport', 'X-01'),
  contract('RunResultsView', 'X-01'),
  exported('runOutputKey', 'X-01'),
  exported('DEFAULT_RUN_SEED', 'A-03'),
  exported('DEFAULT_RUN_DURATION_SECONDS', 'A-03'),
  exported('DEFAULT_TRAJECTORY_SAMPLE_SECONDS', 'A-03'),
  exported('TRANSIT_BUS_LENGTH_METERS', 'A-13'),
  exported('RUN_STATUS_RANK', 'X-01'),
  exported('RUN_TRANSITIONS', 'X-01'),
  exported('PERMISSION_MATRIX', 'A-11'),
  exported('authorize', 'A-11'),
  errorCode('FORBIDDEN', 'A-11'),
  exported('computeRunFingerprint', 'X-01'),
  exported('checkVersionMatchesPatchSet', 'X-01'),
  exported('projectItemsPartitionValue', 'X-01'),
  exported('isProjectDeleting', 'X-01'),
];

describe('simulation-lifecycle contract prerequisites (task 1.2)', () => {
  it.each(CHECKS.map((c) => [`${c.label} (${c.gap})`, c] as const))(
    'provides %s',
    (_name, check) => {
      expect(check.present(), `missing ${check.label} (${check.gap})`).toBe(true);
    },
  );

  it('lists every missing item with its gap ID', () => {
    const missing = CHECKS.filter((c) => !c.present()).map((c) => `${c.label} (${c.gap})`);
    expect(missing, `missing contracts:\n${missing.join('\n')}`).toEqual([]);
  });
});
