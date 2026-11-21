import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { findPhrases, normalizeForMatch } from './wording.js';

const list = JSON.parse(
  readFileSync(new URL('../../../../packages/contracts/fixtures/wording/winner-wording.json', import.meta.url), 'utf8'),
) as Record<string, string[]>;
const all = Object.values(list).flat();
describe('Feature: integrated-e2e', () => {
  it('Property 13: Phrase detection (Validates: Requirements 4.7, 6.3, 8.4)', () => {
    // Feature: integrated-e2e, Property 13: Phrase detection
    // @req REQ-INTEGRATED-E2E-04
    const word = fc.constantFrom('metric', 'run', 'delta', 'seconds', 'queue', 'signal', 'flow');
    fc.assert(
      fc.property(fc.array(word, { maxLength: 8 }), fc.constantFrom(...all), fc.nat(8), fc.boolean(), fc.boolean(), (words, phrase, at, upper, strip) => {
        expect(findPhrases(words.join(' '), all)).toEqual([]);
        let p = phrase.replace(/ /g, '   ');
        if (upper) p = p.toUpperCase();
        if (strip) p = p.normalize('NFD').replace(/\p{Mn}/gu, '');
        const i = Math.min(at, words.length);
        const text = [...words.slice(0, i), p, ...words.slice(i)].join(' ');
        expect(findPhrases(text, all)).toContain(phrase);
      }),
    );
  });
  it('normalizes accents', () => {
    expect(normalizeForMatch('  Más   Rápido ')).toBe('mas rapido');
  });
});
