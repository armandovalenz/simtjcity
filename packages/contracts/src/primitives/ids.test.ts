import { describe, expect, it } from 'vitest';
import { ContractValidationError } from '../errors/adapter.js';
import {
  CandidateIdSchema,
  compareVersionIds,
  ID_PATTERNS,
  ID_PREFIXES,
  ID_SCHEMAS,
  IdempotencyKeySchema,
  scenarioVersionSortKey,
  SumoIdSchema,
  UuidSchema,
  VersionIdSchema,
} from './ids.js';

describe('ID formats', () => {
  it('covers all 14 prefixes', () => {
    expect(ID_PREFIXES).toHaveLength(15);
    expect(Object.keys(ID_PATTERNS).sort()).toEqual([...ID_PREFIXES].sort());
  });

  it('prefixed IDs take 1 to 48 suffix characters starting with a letter or digit', () => {
    expect(ID_SCHEMAS.prj.safeParse('prj-a').success).toBe(true);
    expect(ID_SCHEMAS.dbuild.safeParse(`dbuild-${'a'.repeat(48)}`).success).toBe(true);
    expect(ID_SCHEMAS.prj.safeParse(`prj-${'a'.repeat(49)}`).success).toBe(false);
    expect(ID_SCHEMAS.prj.safeParse('prj-').success).toBe(false);
    expect(ID_SCHEMAS.prj.safeParse('prj--a').success).toBe(false);
    expect(ID_SCHEMAS.prj.safeParse('prj-A').success).toBe(false);
    expect(ID_SCHEMAS.prj.safeParse('run-a').success).toBe(false);
  });

  it('candidate IDs have no prefix', () => {
    expect(CandidateIdSchema.safeParse('c1').success).toBe(true);
    expect(CandidateIdSchema.safeParse('-c1').success).toBe(false);
  });

  it('version IDs run from v000001 to v999999 (RF-27)', () => {
    expect(VersionIdSchema.safeParse('v000001').success).toBe(true);
    expect(VersionIdSchema.safeParse('v999999').success).toBe(true);
    const zero = VersionIdSchema.safeParse('v000000');
    expect(zero.success).toBe(false);
    expect(zero.error?.issues[0]).toMatchObject({ code: 'custom', path: [] });
    expect(VersionIdSchema.safeParse('v1').success).toBe(false);
    expect(VersionIdSchema.safeParse('v0000001').success).toBe(false);
  });

  it('SUMO IDs are printable ASCII without "/"', () => {
    for (const ok of ['-12345#2', ':cluster_1_0', 'a'.repeat(128)]) {
      expect(SumoIdSchema.safeParse(ok).success).toBe(true);
    }
    for (const bad of ['', 'a/b', 'a b', 'é', 'a'.repeat(129)]) {
      expect(SumoIdSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('UUIDs are lowercase and idempotency keys are 16 to 128 characters', () => {
    expect(UuidSchema.safeParse('0f8fad5b-d9cb-469f-a165-70867728950e').success).toBe(true);
    expect(UuidSchema.safeParse('0F8FAD5B-D9CB-469F-A165-70867728950E').success).toBe(false);
    expect(IdempotencyKeySchema.safeParse('A_b-'.repeat(4)).success).toBe(true);
    expect(IdempotencyKeySchema.safeParse('a'.repeat(15)).success).toBe(false);
    expect(IdempotencyKeySchema.safeParse('a'.repeat(129)).success).toBe(false);
  });

  it('builds the version sort key and orders version IDs numerically', () => {
    expect(scenarioVersionSortKey('v000001')).toBe('VERSION#v000001');
    expect(compareVersionIds('v000002', 'v000010')).toBeLessThan(0);
    expect(compareVersionIds('v000010', 'v000010')).toBe(0);
    expect(compareVersionIds('v100000', 'v099999')).toBeGreaterThan(0);
    expect(() => scenarioVersionSortKey('v000000')).toThrow(ContractValidationError);
    expect(() => compareVersionIds('v000000', 'v000001')).toThrow(ContractValidationError);
    expect(['v000010', 'v000001', 'v000002'].sort(compareVersionIds)).toEqual([
      'v000001',
      'v000002',
      'v000010',
    ]);
  });
});
