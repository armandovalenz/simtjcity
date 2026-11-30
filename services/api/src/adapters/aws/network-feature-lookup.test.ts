import { networkRoadsKey } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { validateRecommendationTargets } from '../../domain/recommendation-targets.js';
import { createMemoryPorts } from '../memory/index.js';
import {
  INTERSECTION_NAME_SEPARATOR,
  createNetworkFeatureLookup,
} from './network-feature-lookup.js';

const NET = 'net-01aaaa';
const KEY = { projectId: 'prj-01aaaa', areaId: 'area-01aaaa', networkRevisionId: NET };

const edge = (id: string, from: string, to: string, name?: string) => ({
  type: 'Feature',
  id,
  geometry: {
    type: 'LineString',
    coordinates: [
      [-117.0, 32.52],
      [-117.01, 32.53],
    ],
  },
  properties: {
    kind: 'edge',
    fromJunctionId: from,
    toJunctionId: to,
    laneCount: 2,
    allowsVehicles: true,
    allowsBus: true,
    inStudyArea: true,
    speedMps: 13.9,
    ...(name === undefined ? {} : { name }),
  },
});
const junction = (id: string, signalized: boolean) => ({
  type: 'Feature',
  id,
  geometry: { type: 'Point', coordinates: [-117.0, 32.52] },
  properties: { kind: 'junction', signalized },
});

const ROADS = {
  type: 'FeatureCollection',
  schemaVersion: '1.0.0',
  networkRevisionId: NET,
  transitRoutes: [],
  features: [
    // Av. Revolución has two road segments, so its name alone is ambiguous.
    edge('e-1', 'j-1', 'j-2', 'Av. Revolución'),
    edge('e-2', 'j-2', 'j-3', 'Av. Revolución'),
    edge('e-3', 'j-1', 'j-4', 'Calle Sexta'),
    edge('e-4', 'j-3', 'j-5', 'Calle Octava'),
    edge('e-5', 'j-4', 'j-5'),
    junction('j-1', true),
    junction('j-2', false),
    junction('j-3', false),
    junction('j-4', false),
    junction('j-5', false),
  ],
};

async function lookup(roads: unknown = ROADS) {
  const ports = createMemoryPorts();
  if (roads !== null) {
    await ports.blob.putImmutable(
      networkRoadsKey(KEY),
      new TextEncoder().encode(JSON.stringify(roads)),
      'application/json',
    );
  }
  return createNetworkFeatureLookup({
    blob: ports.blob,
    projectId: KEY.projectId,
    areaId: KEY.areaId,
  });
}

describe('createNetworkFeatureLookup', () => {
  it('names a road segment by its street and adds cross streets when the name is ambiguous', async () => {
    const find = await lookup();
    expect(await find(NET, 'ROAD_SEGMENT', 'e-1')).toEqual({
      displayName: 'Av. Revolución',
      crossStreets: ['Calle Sexta'],
    });
    expect(await find(NET, 'ROAD_SEGMENT', 'e-2')).toEqual({
      displayName: 'Av. Revolución',
      crossStreets: ['Calle Octava'],
    });
    // A unique name needs no cross street.
    expect(await find(NET, 'ROAD_SEGMENT', 'e-3')).toEqual({ displayName: 'Calle Sexta' });
  });

  it('gives an unnamed road segment no name and invents none', async () => {
    expect(await (await lookup())(NET, 'ROAD_SEGMENT', 'e-5')).toEqual({});
  });

  it('names an intersection by the sorted streets that meet there', async () => {
    const find = await lookup();
    expect(await find(NET, 'INTERSECTION', 'j-1')).toEqual({
      displayName: ['Av. Revolución', 'Calle Sexta'].join(INTERSECTION_NAME_SEPARATOR),
    });
    expect(await find(NET, 'INTERSECTION', 'j-5')).toEqual({
      displayName: 'Calle Octava',
    });
  });

  it('resolves a traffic signal only at a signalized intersection', async () => {
    const find = await lookup();
    expect(await find(NET, 'TRAFFIC_SIGNAL', 'j-1')).toEqual({
      displayName: ['Av. Revolución', 'Calle Sexta'].join(INTERSECTION_NAME_SEPARATOR),
    });
    expect(await find(NET, 'TRAFFIC_SIGNAL', 'j-2')).toBeNull();
  });

  it('resolves nothing for an unknown id, kind mix-up, revision or missing document', async () => {
    const find = await lookup();
    expect(await find(NET, 'ROAD_SEGMENT', 'missing')).toBeNull();
    expect(await find(NET, 'ROAD_SEGMENT', 'j-1')).toBeNull();
    expect(await find(NET, 'INTERSECTION', 'e-1')).toBeNull();
    expect(await find('net-01other', 'ROAD_SEGMENT', 'e-1')).toBeNull();
    expect(await (await lookup(null))(NET, 'ROAD_SEGMENT', 'e-1')).toBeNull();
  });

  it('resolves nothing from a document that does not parse or names another revision', async () => {
    expect(await (await lookup({ nope: true }))(NET, 'ROAD_SEGMENT', 'e-1')).toBeNull();
    expect(
      await (
        await lookup({ ...ROADS, networkRevisionId: 'net-01zzzz' })
      )(NET, 'ROAD_SEGMENT', 'e-1'),
    ).toBeNull();
  });

  it('feeds the shared validator: a copied name passes, an invented one is rejected', async () => {
    const find = await lookup();
    const target = {
      kind: 'INTERSECTION',
      id: 'j-1',
      networkRevisionId: NET,
      displayName: 'Av. Revolución / Calle Sexta',
    } as const;
    const text = 'Test the signal at Av. Revolución / Calle Sexta.';
    expect(
      await validateRecommendationTargets({
        targets: [target],
        text,
        networkRevisionId: NET,
        lookup: find,
      }),
    ).toEqual({ ok: true });
    expect(
      await validateRecommendationTargets({
        targets: [{ ...target, displayName: 'Av. Revolución y Calle Sexta' }],
        text: 'Test the signal at Av. Revolución y Calle Sexta.',
        networkRevisionId: NET,
        lookup: find,
      }),
    ).toEqual({ ok: false, reason: 'NAME_MISMATCH', index: 0 });
    const segment = {
      kind: 'ROAD_SEGMENT',
      id: 'e-1',
      networkRevisionId: NET,
      displayName: 'Av. Revolución',
    } as const;
    // Cross streets are required to match when given, and the lookup states them.
    expect(
      (
        await validateRecommendationTargets({
          targets: [{ ...segment, crossStreets: ['Calle Sexta'] }],
          text: 'Look at Av. Revolución.',
          networkRevisionId: NET,
          lookup: find,
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await validateRecommendationTargets({
          targets: [{ ...segment, crossStreets: ['Calle Octava'] }],
          text: 'Look at Av. Revolución.',
          networkRevisionId: NET,
          lookup: find,
        })
      ).ok,
    ).toBe(false);
  });

  it('reads each revision once', async () => {
    const ports = createMemoryPorts();
    await ports.blob.putImmutable(
      networkRoadsKey(KEY),
      new TextEncoder().encode(JSON.stringify(ROADS)),
      'application/json',
    );
    let reads = 0;
    const blob = new Proxy(ports.blob, {
      get(target, property, receiver) {
        if (property === 'get') {
          return (key: string) => {
            reads += 1;
            return target.get(key);
          };
        }
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
    const find = createNetworkFeatureLookup({ blob, projectId: KEY.projectId, areaId: KEY.areaId });
    await Promise.all([find(NET, 'ROAD_SEGMENT', 'e-1'), find(NET, 'INTERSECTION', 'j-1')]);
    expect(reads).toBe(1);
  });
});
