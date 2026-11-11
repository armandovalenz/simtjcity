// Prerequisite test (task 13.1). Every name the playback Feature_Module needs from the shell or
// from `@simtj/contracts` must exist; a missing one fails with the gap ID that owns it.
import * as contracts from '@simtj/contracts';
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
