import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildLongestCatalog } from './longest-catalog';
import type { Catalog } from './locale';

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const graphemes = (s: string): number => Array.from(segmenter.segment(s)).length;

const text = fc
  .array(fc.constantFrom('a', 'é', 'xyz', '👨‍👩‍👧', '🇲🇽', 'e\u0301', ' '), { maxLength: 8 })
  .map((parts) => parts.join(''));

const shape = fc.dictionary(
  fc.stringMatching(/^[a-z]{1,5}$/),
  fc.dictionary(fc.stringMatching(/^[a-z]{1,5}$/), fc.constant(null), { minKeys: 1, maxKeys: 4 }),
  { minKeys: 1, maxKeys: 4 },
);

const pair = shape.chain((s) => {
  const keys = Object.entries(s).flatMap(([ns, inner]) => Object.keys(inner).map((k) => [ns, k] as const));
  return fc
    .tuple(fc.array(text, { minLength: keys.length, maxLength: keys.length }), fc.array(text, { minLength: keys.length, maxLength: keys.length }))
    .map(([en, es]) => {
      const build = (values: string[]): Record<string, Record<string, string>> => {
        const out: Record<string, Record<string, string>> = {};
        keys.forEach(([ns, k], i) => {
          const section = (out[ns] ??= {});
          section[k] = values[i] ?? '';
        });
        return out;
      };
      return { 'en-US': build(en) as Catalog, 'es-MX': build(es) as Catalog };
    });
});

describe('Feature: web-shell-auth', () => {
  // Feature: web-shell-auth, Property 32: The layout-test catalog uses the longer value of each key
  it('Property 32: The layout-test catalog uses the longer value of each key (Validates: Requirements 15.19)', () => {
    fc.assert(
      fc.property(pair, (catalogs) => {
        const longest = buildLongestCatalog(catalogs);
        expect(Object.keys(longest).sort()).toEqual(Object.keys(catalogs['en-US']).sort());
        for (const [ns, section] of Object.entries(catalogs['en-US'])) {
          expect(Object.keys(longest[ns] ?? {}).sort()).toEqual(Object.keys(section).sort());
          for (const [key, en] of Object.entries(section)) {
            const es = catalogs['es-MX'][ns]?.[key] ?? '';
            expect(longest[ns]?.[key]).toBe(graphemes(es) > graphemes(en) ? es : en);
          }
        }
      }),
    );
  });
});
