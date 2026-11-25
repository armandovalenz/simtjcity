// Size and lifecycle example tests (Requirements 1.9, 10.2, 11.8; design DC-3).
//
// - A maximum-size Project, StudyArea, Scenario, ScenarioVersion and Run each
//   serialize to at most MAX_METADATA_ITEM_BYTES (32,768), so each fits in one
//   DynamoDB item (1.9).
// - A maximum-size document of each RunEvent member serializes to at most
//   MAX_MQTT_PAYLOAD_BYTES (131,072, the AWS IoT Core limit) of UTF-8 JSON
//   (11.8). The measured byte counts are printed as DC-3 / DC-45 evidence: the
//   MAX_TELEMETRY_VEHICLES_PER_PART cap of 260 is what keeps a telemetry part
//   under ~120,000 bytes in the worst case (JSON-escaped ids, 23/24-character
//   doubles, 32-character vehicleType).
// - RUN_TRANSITIONS equals the expected list, in the documented order (10.2).
//
// Each maximal document is built here and parsed through its Contract, so the
// size claim is measured on a document the schema actually accepts.

import { describe, expect, it } from 'vitest';
import {
  MAX_ARN_LENGTH,
  MAX_CODE_LENGTH,
  MAX_FAILURE_REASON_LENGTH,
  MAX_FAILURE_REASONS,
  MAX_REASON_IDS,
  MAX_IDEMPOTENCY_KEY_LENGTH,
  MAX_MESSAGE_LENGTH,
  MAX_METADATA_ITEM_BYTES,
  MAX_MQTT_PAYLOAD_BYTES,
  MAX_NAME_LENGTH,
  MAX_S3_KEY_LENGTH,
  MAX_SUMO_ID_LENGTH,
  MAX_TELEMETRY_PARTS,
  MAX_TELEMETRY_VEHICLES_PER_PART,
  MAX_ID_SUFFIX_LENGTH,
} from '../constants/bounds.js';
import { parseContract, type ContractName } from '../validate.js';
import { RUN_TRANSITIONS } from './lifecycle.js';

const UUID = '11111111-2222-3333-4444-555555555555';
const FINGERPRINT = `sha256:${'0'.repeat(64)}`;
const TS = '2026-11-01T09:00:00.500Z';

function repeat(ch: string, n: number): string {
  return ch.repeat(n);
}

/** Byte length of the canonical UTF-8 JSON serialization. */
function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

/** Builds a document, asserts it parses, and returns its UTF-8 JSON byte count. */
function sizeOf(name: ContractName, doc: unknown): number {
  const result = parseContract(name, doc);
  expect(result.ok ? [] : result.issues.fieldErrors).toEqual([]);
  expect(result.ok).toBe(true);
  return jsonBytes(doc);
}

// A maximal S3 key, ARN, name and SUMO id at their length bounds.
const MAX_KEY = `projects/${repeat('k', MAX_S3_KEY_LENGTH - 'projects/'.length)}`;
const MAX_ARN = `arn:${repeat('a', MAX_ARN_LENGTH - 'arn:'.length)}`;
const MAX_NAME = repeat('n', MAX_NAME_LENGTH);
const MAX_IDEM = repeat('i', MAX_IDEMPOTENCY_KEY_LENGTH);

describe('Run sizes and lifecycle (1.9, 10.2, 11.8)', () => {
  it('a maximum-size Run fits in a DynamoDB metadata item (1.9)', () => {
    const run = {
      schemaVersion: '1.0.0',
      runId: 'run-zonario01',
      projectId: 'prj-tijuana',
      scenarioId: 'scn-zonario',
      scenarioVersionId: 'v999999',
      networkRevisionId: 'net-zonario01',
      demandRevisionId: 'demand-rush01',
      seed: 2_147_483_647,
      durationSeconds: 7_200,
      status: 'FAILED',
      idempotencyKey: MAX_IDEM,
      correlationId: UUID,
      createdBy: UUID,
      createdAt: TS,
      updatedAt: TS,
      executionArn: MAX_ARN,
      ecsTaskArn: MAX_ARN,
      resultManifestS3Key: MAX_KEY,
      runFingerprint: FINGERPRINT,
      failure: { category: 'SUMO_ERROR', code: 'DEMAND_TOOL_FAILED', message: repeat('m', MAX_MESSAGE_LENGTH) },
    };
    const bytes = sizeOf('Run', run);
    expect(bytes).toBeLessThanOrEqual(MAX_METADATA_ITEM_BYTES);
  });

  it('a worst-case FAILED StudyArea fits a metadata item (1.9, DC-26)', () => {
    // Worst bytes per character in JSON.stringify output: a control character
    // escapes to 6 bytes (\\u0001); a quote in a SUMO id escapes to 2 bytes.
    const CONTROL = '\u0001';
    const worstId = `"${repeat('"', MAX_SUMO_ID_LENGTH - 1)}`;
    const reason = {
      reason: repeat(CONTROL, MAX_FAILURE_REASON_LENGTH),
      ids: Array.from({ length: MAX_REASON_IDS }, () => worstId),
      count: 10_000_000,
    };
    const studyArea = {
      schemaVersion: '1.0.0',
      areaId: 'area-zonario',
      projectId: 'prj-tijuana',
      name: repeat(CONTROL, MAX_NAME_LENGTH),
      boundary: {
        type: 'Polygon',
        coordinates: [
          [
            [-117.0, 32.4],
            [-116.9, 32.4],
            [-116.9, 32.5],
            [-117.0, 32.5],
            [-117.0, 32.4],
          ],
        ],
      },
      bboxWgs84: [-117.0, 32.4, -116.9, 32.5],
      boundaryS3Key: repeat(CONTROL, MAX_S3_KEY_LENGTH),
      status: 'FAILED',
      failure: {
        code: repeat('A', MAX_CODE_LENGTH),
        reasons: Array.from({ length: MAX_FAILURE_REASONS }, () => reason),
      },
    };
    const bytes = sizeOf('StudyArea', studyArea);
    console.info(`DC-26 worst-case FAILED StudyArea: ${String(bytes)} bytes of ${String(MAX_METADATA_ITEM_BYTES)}`);
    expect(bytes).toBeLessThanOrEqual(MAX_METADATA_ITEM_BYTES);
  });

  it('maximum-size Project, StudyArea, Scenario and ScenarioVersion fit (1.9)', () => {
    const project = {
      schemaVersion: '1.0.0',
      projectId: 'prj-tijuana',
      createdBy: UUID,
      name: MAX_NAME,
      createdAt: TS,
    };
    expect(sizeOf('Project', project)).toBeLessThanOrEqual(MAX_METADATA_ITEM_BYTES);

    const ring = [
      [-117.0, 32.4],
      [-116.9, 32.4],
      [-116.9, 32.5],
      [-117.0, 32.5],
      [-117.0, 32.4],
    ];
    const studyArea = {
      schemaVersion: '1.0.0',
      areaId: 'area-zonario',
      projectId: 'prj-tijuana',
      name: MAX_NAME,
      boundary: { type: 'Polygon', coordinates: [ring] },
      bboxWgs84: [-117.0, 32.4, -116.9, 32.5],
      boundaryS3Key: MAX_KEY,
      status: 'READY',
      networkRevisionId: 'net-zonario01',
    };
    expect(sizeOf('StudyArea', studyArea)).toBeLessThanOrEqual(MAX_METADATA_ITEM_BYTES);

    const scenario = {
      schemaVersion: '1.0.0',
      scenarioId: 'scn-zonario',
      projectId: 'prj-tijuana',
      areaId: 'area-zonario',
      networkRevisionId: 'net-zonario01',
      name: MAX_NAME,
      headVersionId: 'v999999',
      createdBy: '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b',
      createdAt: TS,
    };
    expect(sizeOf('Scenario', scenario)).toBeLessThanOrEqual(MAX_METADATA_ITEM_BYTES);

    const version = {
      schemaVersion: '1.0.0',
      versionId: 'v999999',
      scenarioId: 'scn-zonario',
      projectId: 'prj-tijuana',
      parentVersionId: 'v999998',
      networkRevisionId: 'net-zonario01',
      demandRevisionId: 'demand-rush01',
      interventionsS3Key: MAX_KEY,
      interventionsChecksum: FINGERPRINT,
      operationCount: 200,
      createdBy: { kind: 'AI_APPROVED', userId: UUID, proposalId: 'prop-goal7', candidateId: 'cand-a1' },
      createdAt: TS,
      status: 'READY',
      demandSwitch: {
        fromDemandRevisionId: 'demand-base01',
        toDemandRevisionId: 'demand-rush01',
        selectedBy: UUID,
        selectedAt: TS,
      },
    };
    expect(sizeOf('ScenarioVersion', version)).toBeLessThanOrEqual(MAX_METADATA_ITEM_BYTES);
  });

  it('each maximum-size RunEvent member fits in an MQTT payload (11.8, DC-3)', () => {
    const common = (sequence: number) => ({
      schemaVersion: '1.0.0',
      eventId: 'ev-zonario01',
      runId: 'run-zonario01',
      sequence,
      occurredAt: TS,
      correlationId: UUID,
    });

    const progress = { ...common(1), type: 'run.progress', status: 'RUNNING', progressPercent: 100, simTimeSeconds: 86_400 };
    const stage = { ...common(2), type: 'run.stage', fromStatus: 'RUNNING', toStatus: 'FINALIZING' };
    const warning = { ...common(3), type: 'run.warning', code: repeat('C', MAX_CODE_LENGTH), message: repeat('m', MAX_MESSAGE_LENGTH) };
    const completed = { ...common(4), type: 'run.completed', status: 'SUCCEEDED', resultManifestS3Key: MAX_KEY };
    // A maximum-size telemetry part (DC-45): MAX_TELEMETRY_VEHICLES_PER_PART
    // vehicles at their worst-case serialized width. A vehicleId of 128 `"`
    // characters is valid (pattern `[!-.0-~]`) and JSON-escapes to 256 bytes; the
    // doubles use the longest JS shortest-round-trip form, which is 23 characters
    // for a non-negative value and 24 for a negative one (1.2345678901234567e-100).
    const tiny = 1.2345678901234567e-100;
    const telemetry = {
      schemaVersion: '1.0.0',
      eventId: `ev-${repeat('e', MAX_ID_SUFFIX_LENGTH)}`,
      runId: `run-${repeat('r', MAX_ID_SUFFIX_LENGTH)}`,
      sequence: Number.MAX_SAFE_INTEGER,
      occurredAt: TS,
      correlationId: UUID,
      type: 'run.telemetry',
      sample: {
        simTimeSeconds: tiny,
        part: MAX_TELEMETRY_PARTS,
        partCount: MAX_TELEMETRY_PARTS,
        vehicles: Array.from({ length: MAX_TELEMETRY_VEHICLES_PER_PART }, () => ({
          vehicleId: repeat('"', MAX_SUMO_ID_LENGTH),
          position: [-tiny, -tiny],
          speedMps: tiny,
          headingDeg: tiny,
          vehicleType: repeat('v', 32),
        })),
      },
    };
    const sizes: Record<string, number> = {
      'run.progress': sizeOf('RunEvent', progress),
      'run.stage': sizeOf('RunEvent', stage),
      'run.warning': sizeOf('RunEvent', warning),
      'run.completed': sizeOf('RunEvent', completed),
      'run.telemetry': sizeOf('RunEvent', telemetry),
    };

    // DC-3 evidence: print the measured byte count of each member.
    for (const [type, bytes] of Object.entries(sizes)) {
      console.log(`DC-3 MQTT payload bytes — ${type}: ${String(bytes)} / ${String(MAX_MQTT_PAYLOAD_BYTES)}`);
      expect(bytes).toBeLessThanOrEqual(MAX_MQTT_PAYLOAD_BYTES);
    }
    // DC-45: a worst-case telemetry part stays at or under ~120,000 bytes, leaving
    // about 11 KB of headroom under the 131,072-byte IoT Core limit.
    expect(sizes['run.telemetry']).toBeLessThanOrEqual(120_000);
  });

  it('RUN_TRANSITIONS equals the expected lifecycle edge list (10.2)', () => {
    const expected: [string, string][] = [
      ['CREATED', 'VALIDATING'],
      ['VALIDATING', 'QUEUED'],
      ['QUEUED', 'PREPARING'],
      ['PREPARING', 'RUNNING'],
      ['RUNNING', 'FINALIZING'],
      ['FINALIZING', 'SUCCEEDED'],
      ['CREATED', 'FAILED'],
      ['VALIDATING', 'FAILED'],
      ['QUEUED', 'FAILED'],
      ['PREPARING', 'FAILED'],
      ['RUNNING', 'FAILED'],
      ['FINALIZING', 'FAILED'],
      ['CREATED', 'CANCELLED'],
      ['VALIDATING', 'CANCELLED'],
      ['QUEUED', 'CANCELLED'],
      ['PREPARING', 'CANCELLED'],
      ['RUNNING', 'CANCELLED'],
      ['FINALIZING', 'CANCELLED'],
    ];
    expect(RUN_TRANSITIONS.map(([a, b]) => [a, b])).toEqual(expected);
  });
});
