import { readFileSync } from 'node:fs';
import { RoadsFeatureCollectionSchema, type LonLat } from '@simtj/geospatial';
import { describe, expect, it } from 'vitest';
import { NEAR_STREET_METERS, roadName, roadNameKey, type NamedStreet } from './road-name';
const here: LonLat = [-117.0, 32.53];
// 0.0009 degrees of latitude is about 100 m.
const streetAt = (name: string, dLat: number): NamedStreet => ({
  name,
  coordinates: [
    [-117.001, 32.53 + dLat],
    [-116.999, 32.53 + dLat],
  ],
});
describe('roadName (R2.4)', () => {
  it('uses the street name when there is one', () => {
    expect(roadName('Avenida Revolución', here, [])).toEqual({
      kind: 'named',
      name: 'Avenida Revolución',
    });
  });
  it('says "near" for a named street within 100 m, and picks the closest', () => {
    const r = roadName(undefined, here, [streetAt('Far', 0.0008), streetAt('Close', 0.0003)]);
    expect(r).toEqual({ kind: 'near', street: 'Close' });
    expect(roadNameKey(r)).toEqual({ key: 'editor.setup.road.near', params: { street: 'Close' } });
  });
  it('is unnamed when nothing is within 100 m', () => {
    expect(NEAR_STREET_METERS).toBe(100);
    const r = roadName(undefined, here, [streetAt('Too far', 0.002)]);
    expect(r).toEqual({ kind: 'unnamed' });
    expect(roadNameKey(r)).toEqual({ key: 'editor.setup.road.unnamed', params: {} });
  });
  it('treats an empty name as missing and never returns an ID', () => {
    expect(roadName('   ', here, [])).toEqual({ kind: 'unnamed' });
  });
  it('does not depend on the order of the streets', () => {
    const a = streetAt('B', 0.0003);
    const b = streetAt('A', 0.0003);
    expect(roadName(undefined, here, [a, b])).toEqual(roadName(undefined, here, [b, a]));
  });
  it('measures the lookup time on the Zona Río fixture geometry (recorded, not asserted)', () => {
    // The committed Zona Río fixture carries no street names (0 of 3027 edges), so this test gives
    // every third in-area edge a SYNTHETIC name to measure the lookup cost over real geometry.
    const dir = `${process.cwd()}/../../fixtures/zona-rio/reference`;
    const roads = RoadsFeatureCollectionSchema.parse(
      JSON.parse(readFileSync(`${dir}/roads.geojson`, 'utf8')) as unknown,
    );
    const streets: NamedStreet[] = [];
    const unnamed: LonLat[] = [];
    let i = 0;
    for (const f of roads.features) {
      if (f.properties.kind !== 'edge' || f.geometry.type !== 'LineString') continue;
      const coords = f.geometry.coordinates as unknown as LonLat[];
      i += 1;
      if (i % 3 === 0) streets.push({ name: `synthetic-${String(i)}`, coordinates: coords });
      else if (f.properties.inStudyArea)
        unnamed.push(coords[Math.floor(coords.length / 2)] as LonLat);
    }
    expect(streets.length).toBeGreaterThan(0);
    const sample = unnamed.slice(0, 200);
    const start = performance.now();
    for (const p of sample) roadName(undefined, p, streets);
    const perLookup = (performance.now() - start) / Math.max(sample.length, 1);
    process.stdout.write(
      `MEASURED road-name fallback: ${perLookup.toFixed(3)} ms per lookup, ` +
        `${String(streets.length)} synthetic-named segments, ${String(sample.length)} lookups (brute force, Node)\n`,
    );
    expect(Number.isFinite(perLookup)).toBe(true);
  });
});
