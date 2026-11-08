// Task 4.10: Property 22 for the TAZ writer and parser.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sumoIdArbitrary, zoneSetScenarioArbitrary } from '../testing/index.js';
import { parseTaz } from './taz-parser.js';
import { writeTaz, type TazZone } from './taz-writer.js';
import { validateZones } from './zone-validator.js';

const codeUnitSorted = (values: readonly string[]): string[] =>
  [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** A deterministic permutation driven by generated keys. */
function permute<T>(items: readonly T[], keys: readonly number[]): T[] {
  return items
    .map((item, i) => ({ item, i, key: keys[i % keys.length] ?? 0 }))
    .sort((a, b) => a.key - b.key || a.i - b.i)
    .map((entry) => entry.item);
}

/** Replaces every zone and edge ID with a distinct SumoId rich in XML-special characters. */
function withSpecialIds(zones: readonly TazZone[], pool: readonly string[]): TazZone[] {
  const zoneIds = new Map<string, string>();
  const edgeIds = new Map<string, string>();
  const rename = (map: Map<string, string>, id: string, tag: string): string => {
    let renamed = map.get(id);
    if (renamed === undefined) {
      renamed = `${pool[map.size % pool.length] ?? 'x'}${tag}${String(map.size)}`;
      map.set(id, renamed);
    }
    return renamed;
  };
  return zones.map((zone) => ({
    zoneId: rename(zoneIds, zone.zoneId, 'Z'),
    sourceEdgeIds: zone.sourceEdgeIds.map((id) => rename(edgeIds, id, 'E')),
    sinkEdgeIds: zone.sinkEdgeIds.map((id) => rename(edgeIds, id, 'E')),
  }));
}

function checkRoundTrip(zones: readonly TazZone[], keys: readonly number[]): string {
  const xml = writeTaz(zones);
  const parsed = parseTaz(xml);
  expect(codeUnitSorted([...parsed.keys()])).toEqual(codeUnitSorted(zones.map((z) => z.zoneId)));
  for (const zone of zones) {
    const back = parsed.get(zone.zoneId);
    expect(back).toBeDefined();
    expect(codeUnitSorted(back?.sourceEdgeIds ?? [])).toEqual(codeUnitSorted(zone.sourceEdgeIds));
    expect(codeUnitSorted(back?.sinkEdgeIds ?? [])).toEqual(codeUnitSorted(zone.sinkEdgeIds));
  }

  // Byte-identical output for any zone order and any edge order.
  const shuffled = permute(zones, keys).map((zone) => ({
    zoneId: zone.zoneId,
    sourceEdgeIds: permute(zone.sourceEdgeIds, [...keys].reverse()),
    sinkEdgeIds: permute(zone.sinkEdgeIds, keys),
  }));
  expect(writeTaz(shuffled)).toBe(xml);

  expect(xml).not.toContain('<!--');
  // A '/' appears only in closing tags and self-closing tags.
  expect(xml.replace(/<\/(?:taz|additional)>/g, '').replace(/"\/>/g, '"')).not.toContain('/');
  return xml;
}

describe('TAZ writer and parser round trip', () => {
  it('Property 22: TAZ output round-trips and is deterministic — Validates: Requirements 26.34, 26.19', () => {
    fc.assert(
      fc.property(
        zoneSetScenarioArbitrary,
        fc.array(sumoIdArbitrary, { minLength: 8, maxLength: 16 }),
        fc.array(fc.integer({ min: -1000, max: 1000 }), { minLength: 4, maxLength: 8 }),
        (scenario, pool, keys) => {
          const result = validateZones({
            zones: { type: 'FeatureCollection', features: scenario.features },
            studyArea: scenario.studyArea,
            networkIdIndex: scenario.networkIdIndex,
            featureIndex: scenario.featureIndex,
            gatewayToleranceMeters: scenario.gatewayToleranceMeters,
          });
          expect(result).toMatchObject({ ok: true });
          if (!result.ok) return;

          // Validated zone sets as the Property 20 generators produce them.
          const plain = checkRoundTrip(result.zones, keys);
          expect(plain).not.toMatch(/\d{4}-\d{2}-\d{2}/);

          // The same zone sets with XML-special characters in every zoneId and edge ID.
          checkRoundTrip(withSpecialIds(result.zones, pool), keys);
        },
      ),
    );
  });
});
