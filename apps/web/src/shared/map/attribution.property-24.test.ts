// Feature: web-shell-auth, Property 24: OpenStreetMap is credited once, with its link, and the tile attribution is kept
// Validates: Requirements 8.4
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { composeAttribution, OSM_COPYRIGHT_URL } from './attribution';

const word = fc.stringMatching(/^[A-Za-z0-9]{1,8}$/);
const osmVariant = fc.constantFrom(
  '© OpenStreetMap contributors',
  '&copy; OpenStreetMap contributors',
  '(c) OpenStreetMap',
  'OpenStreetMap contributors',
);

describe('Property 24: attribution', () => {
  it('credits OpenStreetMap once, linked, and keeps the other words', () => {
    fc.assert(
      fc.property(
        fc.array(word, { maxLength: 4 }),
        fc.array(osmVariant, { maxLength: 3 }),
        fc.array(word, { maxLength: 4 }),
        (before, osm, after) => {
          const input = [...before, ...osm, ...after].join(' ');
          const segments = composeAttribution(input);
          const credits = segments.filter((s) => s.textKey === 'map.osmCredit');
          expect(credits).toHaveLength(1);
          expect(credits[0]?.href).toBe(OSM_COPYRIGHT_URL);
          expect(segments[0]).toBe(credits[0]);
          const rest = segments
            .filter((s) => s.textKey === undefined)
            .map((s) => s.text ?? '')
            .join(' ');
          expect(rest.toLowerCase()).not.toContain('openstreetmap');
          expect(rest.split(' ').filter((w) => w !== '')).toEqual([...before, ...after]);
        },
      ),
    );
  });
});
