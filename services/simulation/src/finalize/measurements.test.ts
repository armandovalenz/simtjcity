import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MemoryMetrics } from '../adapters/memory/metrics.js';
import { EmfMetrics } from '../adapters/aws/metrics.js';
import { computeMeasurements, emitMeasurements } from './measurements.js';

const CREATED = '2026-01-01T00:00:00.000Z';

describe('computeMeasurements', () => {
  it('records wall clock, queue time and an estimated cost from the task times and prices', () => {
    // 1 vCPU, 4 GiB, 1800 s on the task: 0.5 h × (1 × 0.04 + 4 × 0.005) = 0.03 USD.
    const result = computeMeasurements(
      {
        startedAt: '2026-01-01T00:00:30.000Z',
        stoppedAt: '2026-01-01T00:30:30.000Z',
        cpu: 1024,
        memory: 4096,
      },
      CREATED,
      { fargateArm64VcpuHourUsd: '0.04', fargateArm64GbHourUsd: '0.005' },
    );
    expect(result).toEqual({
      measurements: {
        wallClockSeconds: 1800,
        queueSeconds: 30,
        estimatedCostUsd: 0.03,
        costIsEstimate: true,
      },
      priceUnavailable: false,
    });
  });

  it('omits the cost and says why when a price is missing', () => {
    const result = computeMeasurements(
      {
        startedAt: '2026-01-01T00:00:30.000Z',
        stoppedAt: '2026-01-01T00:01:30.000Z',
        cpu: 1024,
        memory: 4096,
      },
      CREATED,
      { fargateArm64VcpuHourUsd: '0.04' },
    );
    expect(result.priceUnavailable).toBe(true);
    expect(result.measurements).toEqual({
      wallClockSeconds: 60,
      queueSeconds: 30,
      costIsEstimate: true,
    });
  });

  it('has no measurements when the task never started', () => {
    expect(
      computeMeasurements(
        { startedAt: null, stoppedAt: null, cpu: null, memory: null },
        CREATED,
        {},
      ),
    ).toEqual({ measurements: undefined, priceUnavailable: false });
  });
});

describe('emitMeasurements (17.4)', () => {
  it('writes an EMF line in SimTJ/Simulation with the environment dimension and no user identifier', () => {
    const lines: string[] = [];
    const metrics = new EmfMetrics(
      (line) => lines.push(line),
      () => 1_700_000_000_000,
    );
    emitMeasurements(metrics, 'dev', {
      wallClockSeconds: 12.5,
      queueSeconds: 3,
      estimatedCostUsd: 0.0123,
      costIsEstimate: true,
    });
    expect(lines).toHaveLength(2);
    const [wall, cost] = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(wall).toEqual({
      _aws: {
        Timestamp: 1_700_000_000_000,
        CloudWatchMetrics: [
          {
            Namespace: 'SimTJ/Simulation',
            Dimensions: [['environment']],
            Metrics: [{ Name: 'wallClockSeconds', Unit: 'Seconds' }],
          },
        ],
      },
      environment: 'dev',
      wallClockSeconds: 12.5,
    });
    expect(cost?.['estimatedCostUsd']).toBe(0.0123);
    // The only keys besides the EMF envelope are the dimension and the value.
    expect(Object.keys(cost ?? {}).sort()).toEqual(['_aws', 'environment', 'estimatedCostUsd']);
  });

  it('skips the cost line when there is no estimated cost', () => {
    const metrics = new MemoryMetrics();
    emitMeasurements(metrics, 'dev', {
      wallClockSeconds: 1,
      queueSeconds: 0,
      costIsEstimate: true,
    });
    expect(metrics.values.map((v) => v.name)).toEqual(['wallClockSeconds']);
  });
});

describe('Feature: simulation-lifecycle', () => {
  it('property 32: Measurements follow the formula (Validates: Requirements 17.1, 17.2)', () => {
    const price = fc.double({ min: 0, max: 5, noNaN: true }).map((p) => p.toFixed(6));
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3600 }), // queue seconds
        fc.integer({ min: 0, max: 7200 }), // wall seconds
        fc.constantFrom(256, 512, 1024, 2048, 4096),
        fc.integer({ min: 512, max: 30_720 }),
        fc.option(price, { nil: undefined }),
        fc.option(price, { nil: undefined }),
        (queue, wall, cpu, memory, vcpuPrice, gbPrice) => {
          const created = Date.parse(CREATED);
          const startedAt = new Date(created + queue * 1000).toISOString();
          const stoppedAt = new Date(created + (queue + wall) * 1000).toISOString();
          const { measurements, priceUnavailable } = computeMeasurements(
            { startedAt, stoppedAt, cpu, memory },
            CREATED,
            {
              ...(vcpuPrice === undefined ? {} : { fargateArm64VcpuHourUsd: vcpuPrice }),
              ...(gbPrice === undefined ? {} : { fargateArm64GbHourUsd: gbPrice }),
            },
          );
          expect(measurements?.wallClockSeconds).toBe(wall);
          expect(measurements?.queueSeconds).toBe(queue);
          expect(measurements?.costIsEstimate).toBe(true);
          if (vcpuPrice === undefined || gbPrice === undefined) {
            expect(priceUnavailable).toBe(true);
            expect(measurements?.estimatedCostUsd).toBeUndefined();
            return;
          }
          const expected =
            (wall / 3600) * ((cpu / 1024) * Number(vcpuPrice) + (memory / 1024) * Number(gbPrice));
          expect(measurements?.estimatedCostUsd).toBeCloseTo(expected, 5);
          expect(measurements?.estimatedCostUsd).toBeGreaterThanOrEqual(0);
          // Rounded to six decimals.
          const cost = measurements?.estimatedCostUsd ?? 0;
          expect(Number(cost.toFixed(6))).toBe(cost);
        },
      ),
    );
  });
});
