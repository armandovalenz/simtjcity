// Prerequisite test (task 13.1). Every name the playback Feature_Module needs from the shell or
// from `@simtj/contracts` must exist; a missing one fails with the gap ID that owns it.
import * as contracts from '@simtj/contracts';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as shared from '../../shared';
import * as busHooks from '../../shared/events/use-bus';
import * as catalogCheck from '../../shared/i18n/catalog-check';
import * as terrain from '../../shared/map/terrain';

interface Need {
  readonly gap: string;
  readonly name: string;
  readonly from: Record<string, unknown>;
}

const NEEDS: readonly Need[] = [
  { gap: 'X-05', name: 'useMap', from: shared },
  { gap: 'X-05', name: 'MapProvider', from: shared },
  { gap: 'X-07', name: 'defineEndpoint', from: shared },
  { gap: 'X-07', name: 'useApiClient', from: shared },
  { gap: 'X-05', name: 'useLogger', from: shared },
  { gap: 'X-05', name: 'announce', from: shared },
  { gap: 'X-05', name: 'useT', from: shared },
  { gap: 'X-07', name: 'ErrorMessage', from: shared },
  { gap: 'A-13', name: 'setDataModeLabel', from: shared },
  { gap: 'A-13', name: 'claimSimulatedLabel', from: shared },
  { gap: 'X-10', name: 'useCurrentRole', from: shared },
  { gap: 'A-17', name: 'getEventBus', from: busHooks },
  { gap: 'X-05', name: 'checkCatalogs', from: catalogCheck },
  { gap: 'X-05', name: 'registerTerrainSource', from: terrain },
  { gap: 'A-17', name: 'parseContract', from: contracts },
];

describe('playback contract prerequisites', () => {
  it('finds every shell and contract name, reporting the gap ID of a missing one', () => {
    const missing = NEEDS.filter((n) => typeof n.from[n.name] !== 'function').map(
      (n) => `${n.gap}: ${n.name}`,
    );
    expect(missing).toEqual([]);
  });

  it('finds the RunResultsView contract', () => {
    expect(Object.keys(contracts.CONTRACTS)).toContain('RunResultsView');
  });

  it('finds the App_Event_Bus run state schema used by the live feed binding', async () => {
    const mod = await import('../../shared/events/run-state-snapshot');
    expect(typeof mod.RunStateSnapshotSchema.safeParse).toBe('function');
  });
});

// 3d-sumo-scene prerequisites (task 9.7): the contract additions of request X-02 and the producer
// output of simulation PR #136, read from the committed fixtures.
describe('3d-sumo-scene prerequisites', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const fixture = JSON.parse(
    readFileSync(
      join(
        here,
        '..',
        '..',
        '..',
        '..',
        '..',
        'packages',
        'contracts',
        'fixtures',
        'valid',
        'run-results-view',
        'unversioned',
        'succeeded-signals.json',
      ),
      'utf8',
    ),
  ) as unknown;

  it('finds the signal and geometry contract names (X-02)', () => {
    const names = [
      'SignalStateChunkSchema',
      'SIGNAL_CHUNK_SECONDS',
      'MAX_SIGNAL_CHUNK_BYTES',
      'MAX_NETWORK_GEOMETRY_BYTES',
      'NetworkGeometrySchema',
      'signalStateChunkKey',
    ];
    expect(names.filter((n) => !(n in contracts)).map((n) => `X-02: ${n}`)).toEqual([]);
  });

  it('parses a ResultManifest with signalStateKeys, signalStateChunks and inputSummary (X-02)', () => {
    const parsed = contracts.parseContract('RunResultsView', fixture);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const { manifest, urls } = parsed.value;
    expect(manifest.signalStateKeys?.length).toBeGreaterThan(0);
    expect(manifest.signalStateChunks?.length).toBe(manifest.signalStateKeys?.length);
    expect(manifest.inputSummary).toMatchObject({
      transitRouteCount: expect.any(Number) as number,
    });
    // RunResultsView presigns every signal key (simulation PR #136).
    const presigned = new Set(urls.map((u) => u.s3Key));
    for (const key of manifest.signalStateKeys ?? []) expect(presigned.has(key)).toBe(true);
  });

  it('keeps a manifest without the signal fields valid (older runs)', () => {
    const view = fixture as { manifest: Record<string, unknown> };
    const manifest = Object.fromEntries(
      Object.entries(view.manifest).filter(
        ([k]) => !['signalStateKeys', 'signalStateChunks', 'inputSummary'].includes(k),
      ),
    );
    expect(contracts.parseContract('RunResultsView', { ...view, manifest }).ok).toBe(true);
  });
});
