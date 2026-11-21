import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { presignableKeys } from './presign.js';

describe('presignableKeys', () => {
  const prefix = 'projects/prj-a/runs/run-1/outputs/';

  it('returns the metrics key and the trajectory keys under the prefix', () => {
    expect(
      presignableKeys(
        {
          metricsKey: `${prefix}metrics.json`,
          trajectoryKeys: [`${prefix}trajectories-0001.json.gz`],
        },
        prefix,
      ),
    ).toEqual([`${prefix}metrics.json`, `${prefix}trajectories-0001.json.gz`]);
  });

  it('presigns the edge metrics key after the trajectory keys (X-02)', () => {
    expect(
      presignableKeys(
        {
          metricsKey: `${prefix}metrics.json`,
          trajectoryKeys: [`${prefix}trajectories-0001.json.gz`],
          edgeMetricsKey: `${prefix}edge-metrics.json`,
        },
        prefix,
      ),
    ).toEqual([
      `${prefix}metrics.json`,
      `${prefix}trajectories-0001.json.gz`,
      `${prefix}edge-metrics.json`,
    ]);
    expect(
      presignableKeys(
        {
          trajectoryKeys: [],
          edgeMetricsKey: 'projects/prj-b/runs/run-1/outputs/edge-metrics.json',
        },
        prefix,
      ),
    ).toEqual([]);
  });
  it('presigns every signal chunk key after the edge metrics key (3d-sumo-scene 7.4)', () => {
    const signals = [`${prefix}signal-states-0001.json.gz`, `${prefix}signal-states-0002.json.gz`];
    expect(
      presignableKeys(
        {
          metricsKey: `${prefix}metrics.json`,
          trajectoryKeys: [`${prefix}trajectories-0001.json.gz`],
          edgeMetricsKey: `${prefix}edge-metrics.json`,
          signalStateKeys: signals,
        },
        prefix,
      ),
    ).toEqual([
      `${prefix}metrics.json`,
      `${prefix}trajectories-0001.json.gz`,
      `${prefix}edge-metrics.json`,
      ...signals,
    ]);
  });
  it('adds no URL for absent or empty signalStateKeys, and drops a foreign signal key', () => {
    const base = { metricsKey: `${prefix}metrics.json`, trajectoryKeys: [] };
    expect(presignableKeys(base, prefix)).toEqual([`${prefix}metrics.json`]);
    expect(presignableKeys({ ...base, signalStateKeys: [] }, prefix)).toEqual([
      `${prefix}metrics.json`,
    ]);
    expect(
      presignableKeys(
        {
          ...base,
          signalStateKeys: ['projects/prj-a/runs/run-2/outputs/signal-states-0001.json.gz'],
        },
        prefix,
      ),
    ).toEqual([`${prefix}metrics.json`]);
  });
  it('drops keys of other runs and projects (14.5)', () => {
    expect(
      presignableKeys(
        {
          metricsKey: 'projects/prj-b/runs/run-1/outputs/metrics.json',
          trajectoryKeys: [
            `${prefix}trajectories-0001.json.gz`,
            'projects/prj-a/runs/run-2/outputs/t.gz',
          ],
        },
        prefix,
      ),
    ).toEqual([`${prefix}trajectories-0001.json.gz`]);
  });
});

describe('Feature: simulation-lifecycle', () => {
  it('property 30: Only listed keys under the prefix are presigned (Validates: Requirements 14.5)', () => {
    const name = fc.stringMatching(/^[a-z0-9.-]{1,20}$/);
    const prefixes = [
      'projects/prj-a/runs/run-1/outputs/',
      'projects/prj-a/runs/run-2/outputs/',
      'projects/prj-b/runs/run-1/outputs/',
      'projects/prj-a/runs/run-1/inputs/',
    ];
    const key = fc.tuple(fc.constantFrom(...prefixes), name).map(([p, n]) => `${p}${n}`);
    fc.assert(
      fc.property(
        fc.option(key, { nil: undefined }),
        fc.uniqueArray(key, { maxLength: 15 }),
        fc.option(key, { nil: undefined }),
        fc.option(fc.uniqueArray(key, { maxLength: 6 }), { nil: undefined }),
        (metricsKey, trajectoryKeys, edgeMetricsKey, signalStateKeys) => {
          const outputPrefix = prefixes[0] as string;
          const manifest = {
            ...(metricsKey === undefined ? {} : { metricsKey }),
            trajectoryKeys,
            ...(edgeMetricsKey === undefined ? {} : { edgeMetricsKey }),
            ...(signalStateKeys === undefined ? {} : { signalStateKeys }),
          };
          const result = presignableKeys(manifest, outputPrefix);
          const listed = new Set([
            ...(metricsKey === undefined ? [] : [metricsKey]),
            ...trajectoryKeys,
            ...(edgeMetricsKey === undefined ? [] : [edgeMetricsKey]),
            ...(signalStateKeys ?? []),
          ]);
          const expected = [...listed].filter((k) => k.startsWith(outputPrefix));
          // Exactly the listed keys under the prefix, each once; nothing that was not listed.
          expect([...result].sort()).toEqual([...expected].sort());
          expect(new Set(result).size).toBe(result.length);
          for (const k of result) {
            expect(listed.has(k)).toBe(true);
            expect(k.startsWith(outputPrefix)).toBe(true);
          }
        },
      ),
    );
  });
});
