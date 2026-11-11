import { describe, expect, it } from 'vitest';
import {
  durationsFromLog,
  main,
  MIN_CONNECT_COUNT,
  percentile,
  readConfig,
  ROLE_VARIABLES,
  SKIP_MESSAGE,
  summarize,
} from '../scripts/dev-authz-check.js';

const FULL_ENV: Record<string, string> = {
  SIMTJ_DEV_IOT_ENDPOINT: 'abc-ats.iot.us-west-2.amazonaws.com',
  SIMTJ_DEV_PROJECT_ID: 'prj-abc',
  SIMTJ_DEV_RUN_ID: 'run-abc',
  SIMTJ_DEV_OTHER_RUN_ID: 'run-def',
  ...Object.fromEntries(Object.values(ROLE_VARIABLES).map((v) => [v, 'x.y.z'])),
};

describe('percentile', () => {
  it('uses the nearest rank', () => {
    const v = [5, 1, 4, 2, 3];
    expect(percentile(v, 50)).toBe(3);
    expect(percentile(v, 95)).toBe(5);
    expect(percentile(v, 0)).toBe(1);
    expect(percentile(v, 100)).toBe(5);
  });
  it('does not mutate its input and handles one value', () => {
    const v = [3, 1, 2];
    percentile(v, 50);
    expect(v).toEqual([3, 1, 2]);
    expect(percentile([7], 95)).toBe(7);
  });
  it('is NaN for an empty sample', () => {
    expect(percentile([], 50)).toBeNaN();
  });
  it('summarizes p50, p95 and max', () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(summarize(values)).toEqual({ count: 100, p50: 50, p95: 95, max: 100 });
  });
});

describe('durationsFromLog', () => {
  it('reads durationMs of authorizer.decision lines only', () => {
    const text = [
      '{"event":"authorizer.decision","durationMs":12}',
      'START RequestId: x',
      '{"event":"other","durationMs":99}',
      '{"event":"authorizer.decision","durationMs":30}',
    ].join('\n');
    expect(durationsFromLog(text)).toEqual([12, 30]);
  });
});

describe('readConfig and the skip path', () => {
  it('returns null when any input is missing', () => {
    expect(readConfig({})).toBeNull();
    const rest = { ...FULL_ENV };
    delete rest['SIMTJ_DEV_TOKEN_PLAYER'];
    expect(readConfig(rest)).toBeNull();
  });
  it('rejects an unknown environment name', () => {
    expect(readConfig({ ...FULL_ENV, SIMTJ_DEV_ENV: 'prod' })).toBeNull();
  });
  it('enforces at least 50 connect attempts', () => {
    expect(readConfig({ ...FULL_ENV, SIMTJ_DEV_CONNECT_COUNT: '5' })?.connectCount).toBe(
      MIN_CONNECT_COUNT,
    );
    expect(readConfig({ ...FULL_ENV, SIMTJ_DEV_CONNECT_COUNT: '80' })?.connectCount).toBe(80);
  });
  it('main prints the skip message, exits non-zero and opens no connection', async () => {
    const lines: string[] = [];
    const code = await main({}, { log: (s) => lines.push(s) });
    expect(lines).toEqual([SKIP_MESSAGE]);
    expect(code).not.toBe(0);
  });
});
