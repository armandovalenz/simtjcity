import type { RecommendationTarget } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import {
  validateRecommendationTargets,
  type NetworkFeatureFacts,
  type NetworkFeatureLookup,
} from './recommendation-targets.js';

const NET = 'net-01aaaa';
const OTHER_NET = 'net-01bbbb';

const NETWORK: Readonly<Record<string, NetworkFeatureFacts>> = {
  'ROAD_SEGMENT|edge-1': {
    displayName: 'Av. Revolución',
    crossStreets: ['Calle Sexta', 'Calle Octava'],
  },
  'ROAD_SEGMENT|edge-2': {},
  'INTERSECTION|j-1': { displayName: 'Av. Revolución y Calle Sexta' },
};
const lookup: NetworkFeatureLookup = (revision, kind, id) =>
  Promise.resolve(revision === NET ? (NETWORK[`${kind}|${id}`] ?? null) : null);

const segment = (over: Partial<RecommendationTarget> = {}): RecommendationTarget => ({
  kind: 'ROAD_SEGMENT',
  id: 'edge-1',
  networkRevisionId: NET,
  displayName: 'Av. Revolución',
  ...over,
});
const validate = (
  targets: RecommendationTarget[],
  text = 'Next step to test: widen Av. Revolución.',
) => validateRecommendationTargets({ targets, text, networkRevisionId: NET, lookup });

describe('validateRecommendationTargets', () => {
  it('accepts targets that resolve, match the network data and appear in the text', async () => {
    const intersection: RecommendationTarget = {
      kind: 'INTERSECTION',
      id: 'j-1',
      networkRevisionId: NET,
      displayName: 'Av. Revolución y Calle Sexta',
    };
    expect(
      await validate(
        [segment({ crossStreets: ['Calle Octava', 'Calle Sexta'] }), intersection],
        'Test Av. Revolución and Av. Revolución y Calle Sexta.',
      ),
    ).toEqual({ ok: true });
  });

  it('accepts an empty list (a recommendation about the whole scenario)', async () => {
    expect(await validate([])).toEqual({ ok: true });
  });

  it('accepts an unnamed road segment that carries no name', async () => {
    const unnamed: RecommendationTarget = {
      kind: 'ROAD_SEGMENT',
      id: 'edge-2',
      networkRevisionId: NET,
    };
    expect(await validate([unnamed])).toEqual({ ok: true });
  });

  it('rejects an id that does not resolve in the revision', async () => {
    expect(await validate([segment({ id: 'edge-404' })])).toEqual({
      ok: false,
      reason: 'UNRESOLVED_TARGET',
      index: 0,
    });
  });

  it('rejects a kind that does not match the id (a road segment id used as an intersection)', async () => {
    expect(await validate([segment({ kind: 'INTERSECTION' })])).toMatchObject({
      reason: 'UNRESOLVED_TARGET',
    });
  });

  it('rejects a target in another network revision', async () => {
    expect(await validate([segment({ networkRevisionId: OTHER_NET })])).toMatchObject({
      reason: 'REVISION_MISMATCH',
    });
  });

  it('rejects a display name that differs from the network data', async () => {
    expect(
      await validate([segment({ displayName: 'Av. Constitución' })], 'Widen Av. Constitución.'),
    ).toEqual({ ok: false, reason: 'NAME_MISMATCH', index: 0 });
  });

  it('rejects an invented name for a feature that has none', async () => {
    const invented: RecommendationTarget = {
      kind: 'ROAD_SEGMENT',
      id: 'edge-2',
      networkRevisionId: NET,
      displayName: 'Calle Falsa',
    };
    expect(await validate([invented], 'Widen Calle Falsa.')).toMatchObject({
      reason: 'NAME_MISMATCH',
    });
  });

  it('rejects a missing name for a feature that has one', async () => {
    const nameless: RecommendationTarget = { ...segment() };
    delete nameless.displayName;
    expect(await validate([nameless])).toMatchObject({ reason: 'NAME_MISMATCH' });
  });

  it('rejects cross streets that differ from the network data', async () => {
    expect(
      await validate([segment({ crossStreets: ['Calle Sexta', 'Calle Novena'] })]),
    ).toMatchObject({
      reason: 'NAME_MISMATCH',
    });
  });

  it('rejects a display name that the text does not mention', async () => {
    expect(await validate([segment()], 'Next step to test: widen the main road.')).toEqual({
      ok: false,
      reason: 'NAME_NOT_IN_TEXT',
      index: 0,
    });
  });

  it('reports the index of the first rejected target', async () => {
    expect(await validate([segment(), segment({ id: 'edge-404' })])).toMatchObject({ index: 1 });
  });

  it('treats a failing lookup as unresolved', async () => {
    const failing: NetworkFeatureLookup = () => Promise.reject(new Error('store down'));
    expect(
      await validateRecommendationTargets({
        targets: [segment()],
        text: 'Av. Revolución',
        networkRevisionId: NET,
        lookup: failing,
      }),
    ).toMatchObject({ reason: 'UNRESOLVED_TARGET' });
  });
});
