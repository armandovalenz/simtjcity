// Prerequisite test (task 1.2, gap X-01): fails naming every Contract, constant or function this
// spec needs from @simtj/contracts that is missing. It must pass before task 2 starts.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as contracts from '@simtj/contracts';
import * as testing from '@simtj/contracts/testing';

const REQUIRED_VALUES = [
  'parseContract',
  'toErrorEnvelope',
  'canonicalJson',
  'isNewerEvent',
  'authorize',
  'ROLES',
  'PERMISSION_MATRIX',
  'ID_PATTERNS',
  'ERROR_CODE_TABLE',
  'MAX_MQTT_PAYLOAD_BYTES',
  'MAX_TELEMETRY_VEHICLES_PER_PART',
  'MAX_TELEMETRY_PARTS',
  'MAX_MESSAGE_LENGTH',
  'RunEventSchema',
  'TelemetrySampleSchema',
  'RunSchema',
  'ErrorEnvelopeSchema',
  'RUN_STATUS_RANK',
] as const;

const REQUIRED_ERROR_CODES = [
  'EVENT_INVALID',
  'PUBLISH_FAILED',
  'EVENT_SEQUENCE_STALE',
  'TOPIC_ID_INVALID',
  'PAYLOAD_TOO_LARGE',
  'INTERNAL_ERROR',
] as const;

const REQUIRED_ARBITRARIES = [
  'runEventArbitrary',
  'runArbitrary',
  'telemetrySampleArbitrary',
] as const;

describe('contract prerequisites (X-01)', () => {
  it('exports every value this spec needs from @simtj/contracts', () => {
    const missing = REQUIRED_VALUES.filter((name) => !(name in contracts));
    expect(missing, `Missing from @simtj/contracts (X-01/X-02): ${missing.join(', ')}`).toEqual([]);
  });

  it('declares every error code this spec raises', () => {
    const table = contracts.ERROR_CODE_TABLE as Record<string, unknown>;
    const missing = REQUIRED_ERROR_CODES.filter((code) => !(code in table));
    expect(missing, `Missing ERROR_CODE_TABLE rows (X-01): ${missing.join(', ')}`).toEqual([]);
  });

  it('exports the RunEvent, Run and TelemetrySample arbitraries', () => {
    const missing = REQUIRED_ARBITRARIES.filter((name) => !(name in testing));
    expect(missing, `Missing from @simtj/contracts/testing (X-01): ${missing.join(', ')}`).toEqual(
      [],
    );
  });

  it('commits RunEvent fixtures, valid and invalid', () => {
    const base = testing.CONTRACT_FIXTURES_DIR;
    const missing = ['valid', 'invalid']
      .map((kind) => join(base, kind, 'run-event'))
      .filter((dir) => !existsSync(dir));
    expect(missing, `Missing RunEvent fixture directories (X-01): ${missing.join(', ')}`).toEqual(
      [],
    );
  });
});
