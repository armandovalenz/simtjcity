import fc from 'fast-check';
import {
  MAX_RUN_RUNTIME_SECONDS,
  RUN_INPUT_ARTIFACT_ROLES,
  type DemandRevisionManifest,
  type NetworkRevisionManifest,
  type Run,
  type ScenarioVersion,
} from '@simtj/contracts';
import { runArbitrary, sha256ChecksumArbitrary } from '@simtj/contracts/testing';
import { describe, expect, it } from 'vitest';
import { PROJECT_ID, fixture } from '../../test/world.js';
import { createdRun } from '../../test/fakes.js';
import { buildRunInputManifest, outputPrefixOf, type RunInputSources } from './run-input.js';

const network = fixture('network-revision-manifest', 'full') as unknown as NetworkRevisionManifest;
const demand = fixture('demand-revision-manifest', 'ready') as unknown as DemandRevisionManifest;
const version = {
  ...fixture('scenario-version', 'user-first-version'),
  projectId: PROJECT_ID,
} as unknown as ScenarioVersion;

function pick<T extends { role: string }>(entries: readonly T[], role: string): T {
  const found = entries.find((a) => a.role === role);
  if (found === undefined) throw new Error(`missing ${role}`);
  return found;
}

const sources = (run: Run): RunInputSources => ({
  run,
  version,
  network: {
    manifest: network,
    s3Key: 'projects/p/network-manifest.json',
    checksum: `sha256:${'a'.repeat(64)}`,
  },
  demand: {
    manifest: demand,
    s3Key: 'projects/p/demand-manifest.json',
    checksum: `sha256:${'b'.repeat(64)}`,
  },
  runTaskTimeoutSeconds: 3600,
  maxUnroutableFraction: '0.02',
  telemetry: false,
});

describe('buildRunInputManifest', () => {
  it("lists exactly one artifact per role with the producers' checksums and keys (3.15, 3.21)", () => {
    const run = createdRun('run-abc', { projectId: PROJECT_ID });
    const m = buildRunInputManifest(sources(run));
    expect(m.artifacts.map((a) => a.role)).toEqual([...RUN_INPUT_ARTIFACT_ROLES]);
    const byRole = Object.fromEntries(m.artifacts.map((a) => [a.role, a]));
    const net = pick(network.artifacts, 'network');
    const roads = pick(network.artifacts, 'roads');
    expect(byRole['network']).toEqual({
      role: 'network',
      s3Key: net.s3Key,
      checksum: net.checksum,
    });
    expect(byRole['roads']).toEqual({
      role: 'roads',
      s3Key: roads.s3Key,
      checksum: roads.checksum,
    });
    expect(byRole['patchSet']).toEqual({
      role: 'patchSet',
      s3Key: version.interventionsS3Key,
      checksum: version.interventionsChecksum,
    });
    expect(byRole['networkManifest']?.checksum).toBe(`sha256:${'a'.repeat(64)}`);
    expect(byRole['demandManifest']?.checksum).toBe(`sha256:${'b'.repeat(64)}`);
  });

  it('sets maxRuntimeSeconds = runTaskTimeoutSeconds - 120, the fraction, telemetry and the prefix (2.6)', () => {
    const run = createdRun('run-abc', { projectId: PROJECT_ID });
    const m = buildRunInputManifest({ ...sources(run), telemetry: true });
    expect(m).toMatchObject({
      maxRuntimeSeconds: 3480,
      maxUnroutableFraction: '0.02',
      telemetry: true,
      outputPrefix: `projects/${PROJECT_ID}/runs/run-abc/outputs/`,
      seed: run.seed,
      durationSeconds: run.durationSeconds,
      correlationId: run.correlationId,
    });
    expect(outputPrefixOf(run)).toBe(m.outputPrefix);
  });

  it('refuses a producer manifest that lacks a required role (stored defect)', () => {
    const run = createdRun('run-abc', { projectId: PROJECT_ID });
    const withoutRoads = {
      ...network,
      artifacts: network.artifacts.filter((a) => a.role !== 'roads'),
    };
    expect(() =>
      buildRunInputManifest({
        ...sources(run),
        network: { ...sources(run).network, manifest: withoutRoads },
      }),
    ).toThrow('stored data does not match its contract');
  });
});

describe('Feature: simulation-lifecycle', () => {
  it("property 25: The Run_Input_Manifest copies its producers' checksums (Validates: Requirements 3.15, 3.21)", () => {
    const checksum = sha256ChecksumArbitrary;
    fc.assert(
      fc.property(
        runArbitrary,
        fc.array(checksum, {
          minLength: network.artifacts.length,
          maxLength: network.artifacts.length,
        }),
        fc.array(checksum, {
          minLength: demand.artifacts.length,
          maxLength: demand.artifacts.length,
        }),
        checksum,
        checksum,
        checksum,
        fc.integer({ min: 121, max: MAX_RUN_RUNTIME_SECONDS + 120 }),
        (run, netSums, demSums, patchSum, netManifestSum, demManifestSum, timeout) => {
          const net = {
            ...network,
            artifacts: network.artifacts.map((a, i) => ({ ...a, checksum: netSums[i] as string })),
          };
          const dem = {
            ...demand,
            artifacts: demand.artifacts.map((a, i) => ({ ...a, checksum: demSums[i] as string })),
          };
          const v = { ...version, interventionsChecksum: patchSum };
          const m = buildRunInputManifest({
            run,
            version: v,
            network: {
              manifest: net,
              s3Key: 'projects/x/net-manifest.json',
              checksum: netManifestSum,
            },
            demand: {
              manifest: dem,
              s3Key: 'projects/x/demand-manifest.json',
              checksum: demManifestSum,
            },
            runTaskTimeoutSeconds: timeout,
            maxUnroutableFraction: '0.5',
            telemetry: false,
          });
          // Exactly one artifact per role.
          for (const role of RUN_INPUT_ARTIFACT_ROLES) {
            expect(m.artifacts.filter((a) => a.role === role)).toHaveLength(1);
          }
          const sum = (role: string) => m.artifacts.find((a) => a.role === role)?.checksum;
          expect(sum('network')).toBe(net.artifacts.find((a) => a.role === 'network')?.checksum);
          expect(sum('roads')).toBe(net.artifacts.find((a) => a.role === 'roads')?.checksum);
          expect(sum('vtypes')).toBe(dem.artifacts.find((a) => a.role === 'vtypes')?.checksum);
          expect(sum('routes')).toBe(dem.artifacts.find((a) => a.role === 'routes')?.checksum);
          expect(sum('patchSet')).toBe(patchSum);
          expect(sum('networkManifest')).toBe(netManifestSum);
          expect(sum('demandManifest')).toBe(demManifestSum);
          expect(m.interventionsChecksum).toBe(patchSum);
          expect(m.maxRuntimeSeconds).toBe(timeout - 120);
        },
      ),
    );
  });
});
