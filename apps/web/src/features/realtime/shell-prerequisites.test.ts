// Shell prerequisite test (tasks 1.4). Every item the realtime Feature_Module needs from
// `apps/web/src/shared` or the web package that is not there yet is a gap owned by
// `web-shell-agent`. Each gap is its own `it.fails`: green while the gap is open, red the moment
// it closes, which is the cue to turn it into a plain `it` (same convention as the shell's own
// run-state-guard prerequisite). Must be all plain `it` before task 8 (UI) starts.
import { describe, expect, it } from 'vitest';
import * as shared from '../../shared';
import en from '../../shared/i18n/en-US.json';
import es from '../../shared/i18n/es-MX.json';
import pkg from '../../../package.json';

const REQUIRED_SHARED_EXPORTS = [
  'defineEndpoint',
  'ErrorMessage',
  'useCurrentRole',
  'setDataModeLabel',
  'claimSimulatedLabel',
  'announce',
] as const;

const STATUS_KEYS = [
  'CREATED',
  'VALIDATING',
  'QUEUED',
  'PREPARING',
  'RUNNING',
  'FINALIZING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
].map((s) => `status.${s}`);
const FAILURE_KEYS = [
  'INVALID_INPUT',
  'NETWORK_INVALID',
  'DEMAND_INVALID',
  'SIMULATION_ERROR',
  'RESOURCE_LIMIT',
  'TIMEOUT',
  'INTERNAL',
].map((s) => `failure.${s}`);
/** The key list of design.md "Run_Status_Panel" (X-04 and X-14). */
export const REQUIRED_CATALOG_KEYS = [
  ...STATUS_KEYS,
  'announce.status',
  'announce.progress',
  'announce.connection.reconnecting',
  'announce.connection.offline',
  'connection.connected',
  'connection.reconnecting',
  'connection.offline',
  'reconnect',
  'lastKnown',
  'stale',
  'telemetryNote',
  'replayHandoff',
  'openReplay',
  'liveNotConnected',
  'runFailed',
  'runCancelled',
  ...FAILURE_KEYS,
  'liveUnavailableForRole',
  'storedStatus',
  'simulatedNote',
  'title',
] as const;

const realtimeKeys = (catalog: unknown): Record<string, unknown> =>
  (catalog as { realtime?: Record<string, unknown> }).realtime ?? {};

const importable = async (spec: string): Promise<boolean> => {
  try {
    await import(/* @vite-ignore */ spec);
    return true;
  } catch {
    return false;
  }
};

describe('shell prerequisites for the realtime Feature_Module', () => {
  it('shared exports the read-side surface this module uses', () => {
    const missing = REQUIRED_SHARED_EXPORTS.filter((name) => !(name in shared));
    expect(missing, `Missing from apps/web/src/shared: ${missing.join(', ')}`).toEqual([]);
  });

  it('openReplay and liveNotConnected exist in both catalogs (X-14)', () => {
    for (const catalog of [en, es]) {
      const keys = realtimeKeys(catalog);
      expect(typeof keys['openReplay']).toBe('string');
      expect(typeof keys['liveNotConnected']).toBe('string');
    }
  });

  it('the realtime.runState guard schema exists (X-13)', async () => {
    const mod = await import('../../shared/events/run-state-snapshot');
    expect(mod.RunStateSnapshotSchema).toBeDefined();
  });

  it('RealtimeControllerHandle.start accepts an optional target (X-12)', () => {
    const calls: unknown[] = [];
    const handle: shared.RealtimeControllerHandle = {
      start(target): void {
        calls.push(target);
      },
      stop(): void {},
    };
    handle.start();
    handle.start({ projectId: 'prj-a', runId: 'run-a' });
    expect(calls).toEqual([undefined, { projectId: 'prj-a', runId: 'run-a' }]);
  });

  // X-04: catalog keys for the Run_Status_Panel and Stored_Run_View, owner web-shell-agent.
  it.fails(
    'every realtime.* catalog key exists and is non-empty in en-US and es-MX (gap X-04)',
    () => {
      for (const [name, catalog] of [
        ['en-US', en],
        ['es-MX', es],
      ] as const) {
        const keys = realtimeKeys(catalog);
        const missing = REQUIRED_CATALOG_KEYS.filter(
          (k) => typeof keys[k] !== 'string' || keys[k].length === 0,
        );
        expect(missing, `${name} is missing realtime.* keys (X-04): ${missing.join(', ')}`).toEqual(
          [],
        );
      }
    },
  );

  // X-05: web package.json dependencies, owner web-shell-agent.
  it.fails('apps/web depends on mqtt and @simtj/realtime (gap X-05)', async () => {
    const deps = (pkg as { dependencies: Record<string, string> }).dependencies;
    expect(deps['mqtt'], 'apps/web/package.json lacks mqtt (X-05)').toBeDefined();
    expect(
      deps['@simtj/realtime'],
      'apps/web/package.json lacks @simtj/realtime (X-05)',
    ).toBeDefined();
    expect(await importable('mqtt'), 'mqtt does not resolve from apps/web (X-05)').toBe(true);
    expect(
      await importable('@simtj/realtime/topics'),
      '@simtj/realtime/topics does not resolve from apps/web (X-05)',
    ).toBe(true);
  });

  // The Client_Logger already sanitizes at its sink, but design 12.4 applies `sanitizeEntry` after
  // the allowlist; asking for it on the shared index (new gap, X-16).
  it.fails('shared exports sanitizeEntry (gap X-16)', () => {
    expect('sanitizeEntry' in shared, 'sanitizeEntry is not exported by apps/web/src/shared').toBe(
      true,
    );
  });
});
