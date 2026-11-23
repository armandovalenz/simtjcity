// Boundary validation of the transit display files.
import { describe, expect, it } from 'vitest';
import {
  MAX_TRANSIT_FILE_BYTES,
  parseTransitRoutes,
  parseTransitTerminals,
  toPosition,
} from './transit-data';
import { collection, routeFeature, terminalFeature } from './transit-fixtures';

describe('parseTransitRoutes', () => {
  it('accepts valid routes and keeps the foreign members', () => {
    const result = parseTransitRoutes(
      JSON.stringify(collection([routeFeature('r1', 'Op A'), routeFeature('r2', 'Op B')])),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.collection.features).toHaveLength(2);
    expect(result.value.skipped).toBe(0);
    expect(result.value.attribution).toContain('OpenStreetMap');
    expect(result.value.catalogVersion).toBe('transit-catalog-0123456789ab');
  });

  it('skips and counts invalid features', () => {
    const bad = [
      routeFeature('r2', 'Op A', {}, { type: 'Point', coordinates: [-117, 32] }),
      routeFeature(
        'r3',
        'Op A',
        {},
        {
          type: 'LineString',
          coordinates: [
            [-117, 32],
            [Number.NaN, 1],
          ],
        },
      ),
      routeFeature(
        'r4',
        'Op A',
        {},
        {
          type: 'LineString',
          coordinates: [
            [32.5, -117.0],
            [-117.0, 120],
          ],
        },
      ),
      routeFeature('r5', 'Op A', { mode: 'ferry' }),
      routeFeature('r6', 'Op A', { tier: 'great' }),
      routeFeature('r7', 'Op A', { operator: '' }),
      routeFeature('r8', 'Op A', { matchedRatio: 1.5 }),
      null,
      'nope',
    ];
    const result = parseTransitRoutes(
      JSON.stringify(collection([routeFeature('r1', 'Op A'), ...bad])),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.collection.features.map((f) => f.properties.routeId)).toEqual(['r1']);
    expect(result.value.skipped).toBe(bad.length);
  });

  it('drops an invalid fareText but keeps the route', () => {
    const result = parseTransitRoutes(
      JSON.stringify(
        collection([routeFeature('r1', 'Op A', { fareText: 12, scheduleText: null })]),
      ),
    );
    expect(result.ok && result.value.collection.features[0]?.properties.fareText).toBeNull();
  });

  it('rejects a file larger than the cap', () => {
    const huge = 'x'.repeat(MAX_TRANSIT_FILE_BYTES + 1);
    expect(parseTransitRoutes(huge)).toEqual({ ok: false, reason: 'tooLarge' });
  });

  it.each([
    ['not json', '{'],
    ['not a collection', JSON.stringify({ type: 'Feature' })],
    ['bad version', JSON.stringify(collection([], { catalogVersion: 'latest' }))],
    ['no attribution', JSON.stringify(collection([], { attribution: '  ' }))],
    ['features not an array', JSON.stringify(collection([], { features: {} }))],
  ])('rejects the whole file: %s', (_name, text) => {
    expect(parseTransitRoutes(text)).toEqual({ ok: false, reason: 'malformed' });
  });
});

describe('parseTransitTerminals', () => {
  it('accepts closed polygons and skips open rings', () => {
    const open = terminalFeature('t2', 'Op A') as { geometry: { coordinates: number[][][] } };
    open.geometry.coordinates[0] = [
      [-117.03, 32.52],
      [-117.029, 32.52],
      [-117.029, 32.521],
      [-117.028, 32.52],
    ];
    const result = parseTransitTerminals(
      JSON.stringify(collection([terminalFeature('t1', 'Op A'), open])),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.collection.features).toHaveLength(1);
    expect(result.value.skipped).toBe(1);
  });
});

describe('toPosition', () => {
  it('keeps [lon, lat] and drops an altitude member', () => {
    expect(toPosition([-117.03, 32.52, 10])).toEqual([-117.03, 32.52]);
  });
  it.each([[[1]], [['a', 'b']], [[Infinity, 0]], [[0, 91]], [[181, 0]]])('rejects %j', (value) => {
    expect(toPosition(value)).toBeNull();
  });
});
