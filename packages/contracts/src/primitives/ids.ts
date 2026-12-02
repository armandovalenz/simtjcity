// ID formats (Requirements 19.1, 19.2, 19.4, 19.5, 19.7, 24.41; design DC-12).
// Patterns use only portable constructs (literals, classes, {m,n}, anchors), so
// JavaScript and the Rust regex engine of pydantic-core accept the same strings.

import type { z } from 'zod';
import {
  MAX_ID_SUFFIX_LENGTH,
  MAX_IDEMPOTENCY_KEY_LENGTH,
  MAX_SUMO_ID_LENGTH,
  MIN_IDEMPOTENCY_KEY_LENGTH,
} from '../constants/bounds.js';
import { ContractValidationError, toContractIssues } from '../errors/adapter.js';
import { boundedString, contractString } from './bounded.js';
import { addRefinementIssue } from './refinement.js';

/** Prefixes of generated IDs (19.1, 24.41). */
export const ID_PREFIXES = [
  'prj',
  'area',
  'net',
  'demand',
  'scn',
  'run',
  'op',
  'prop',
  'rep',
  'cmp',
  'ev',
  'req',
  'zones',
  'dbuild',
  'rec',
] as const;

export type IdPrefix = (typeof ID_PREFIXES)[number];

/** 1 to MAX_ID_SUFFIX_LENGTH characters of `[a-z0-9-]`, starting with a letter or digit. */
const ID_SUFFIX = `[a-z0-9][a-z0-9-]{0,${String(MAX_ID_SUFFIX_LENGTH - 1)}}`;

/** `^<prefix>-[a-z0-9][a-z0-9-]{0,47}$` for each prefix. */
export const ID_PATTERNS: Readonly<Record<IdPrefix, RegExp>> = Object.freeze(
  Object.fromEntries(ID_PREFIXES.map((p) => [p, new RegExp(`^${p}-${ID_SUFFIX}$`)])) as Record<
    IdPrefix,
    RegExp
  >,
);

/** One string schema per prefix, for use as a field type. */
export const ID_SCHEMAS: Readonly<Record<IdPrefix, z.ZodString>> = Object.freeze(
  Object.fromEntries(ID_PREFIXES.map((p) => [p, contractString().regex(ID_PATTERNS[p])])) as Record<
    IdPrefix,
    z.ZodString
  >,
);

/** A `run-` run ID (A-16, X-07): a string matching `ID_PATTERNS.run`. A plain string type, not a brand. */
export type RunId = string;
/** `candidateId`: no prefix, scoped to its proposal (DC-12). */
export const CANDIDATE_ID_PATTERN = new RegExp(`^${ID_SUFFIX}$`);
export const CandidateIdSchema = contractString().regex(CANDIDATE_ID_PATTERN);

/** `v` followed by exactly 6 digits (19.2, D-05). `v000000` is excluded by RF-27. */
export const VERSION_ID_PATTERN = /^v[0-9]{6}$/;
const FIRST_VERSION_ID_FLOOR = 'v000000';

export const VersionIdSchema = contractString()
  .regex(VERSION_ID_PATTERN)
  .superRefine((value, ctx) => {
    // RF-27: a lookahead would break the portable regex rule.
    if (value === FIRST_VERSION_ID_FLOOR) {
      addRefinementIssue(
        ctx,
        [],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'Version IDs start at v000001.',
      );
    }
  });

export type VersionId = z.infer<typeof VersionIdSchema>;

/**
 * SUMO-native IDs (19.4): 1 to MAX_SUMO_ID_LENGTH printable ASCII characters
 * 0x21–0x7E except `/` (0x2F), so `-12345#2` and `:cluster_1_0` are valid.
 */
export const SUMO_ID_PATTERN = new RegExp(`^[!-.0-~]{1,${String(MAX_SUMO_ID_LENGTH)}}$`);
export const SumoIdSchema = boundedString('MAX_SUMO_ID_LENGTH', {
  min: 1,
  pattern: SUMO_ID_PATTERN,
});

/** Lowercase UUID of any version: Cognito `sub` and `correlationId` (19.5). */
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const UuidSchema = contractString().regex(UUID_PATTERN);

/** `idempotencyKey`: 16 to 128 characters of `[A-Za-z0-9_-]` (19.5). */
export const IDEMPOTENCY_KEY_PATTERN = new RegExp(
  `^[A-Za-z0-9_-]{${String(MIN_IDEMPOTENCY_KEY_LENGTH)},${String(MAX_IDEMPOTENCY_KEY_LENGTH)}}$`,
);
export const IdempotencyKeySchema = boundedString('MAX_IDEMPOTENCY_KEY_LENGTH', {
  min: 'MIN_IDEMPOTENCY_KEY_LENGTH',
  pattern: IDEMPOTENCY_KEY_PATTERN,
});

function assertVersionId(versionId: string): void {
  const parsed = VersionIdSchema.safeParse(versionId, { reportInput: true });
  if (!parsed.success) {
    throw new ContractValidationError('invalid versionId', toContractIssues(parsed.error));
  }
}

/** DynamoDB sort key of a scenario version: `VERSION#v000001` (19.7). */
export function scenarioVersionSortKey(versionId: VersionId): string {
  assertVersionId(versionId);
  return `VERSION#${versionId}`;
}

/** Negative, zero or positive by the numeric order of the 6 digits. */
export function compareVersionIds(a: VersionId, b: VersionId): number {
  assertVersionId(a);
  assertVersionId(b);
  return Number(a.slice(1)) - Number(b.slice(1));
}
