// @vitest-environment node
// spin-agent-delegation 4.4: every Delegation card string exists in en-US and es-MX with the same
// placeholders, none is empty, and the copy never says edge or junction (glossary.md).
import { describe, expect, it } from 'vitest';
import en from '../i18n/en-US.json';
import es from '../i18n/es-MX.json';
import { findBannedWording } from '../i18n/banned-wording';

const pick = (catalog: { helper: Record<string, string> }): Record<string, string> =>
  Object.fromEntries(Object.entries(catalog.helper).filter(([k]) => k.startsWith('delegation.')));
const EN = pick(en);
const ES = pick(es);
const placeholders = (s: string): string[] =>
  [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as string).sort();

describe('helper.delegation catalog', () => {
  it('has the card strings in both locales', () => {
    expect(Object.keys(EN).length).toBeGreaterThanOrEqual(30);
    expect(Object.keys(ES).sort()).toEqual(Object.keys(EN).sort());
    for (const key of [
      'delegation.titlePlanning',
      'delegation.titleEvaluation',
      'delegation.stop',
      'delegation.placeId',
      'delegation.unnamedRoadSegment',
      'delegation.noMap',
    ]) {
      expect(EN[key]).toBeTruthy();
      expect(ES[key]).toBeTruthy();
    }
  });

  it('keeps placeholders equal across locales and values non-empty', () => {
    for (const [key, value] of Object.entries(EN)) {
      expect(value.trim(), key).not.toBe('');
      expect(ES[key]?.trim(), key).toBeTruthy();
      expect(placeholders(ES[key] ?? ''), key).toEqual(placeholders(value));
    }
  });

  it('says road segment and intersection, never edge or junction, and no banned wording', () => {
    const words = /\b(edges?|junctions?|bordes?)\b/i;
    for (const [key, value] of [...Object.entries(EN), ...Object.entries(ES)]) {
      expect(value, key).not.toMatch(words);
    }
    expect(EN['delegation.kindRoadSegment']).toBe('Road segment');
    expect(EN['delegation.kindIntersection']).toBe('Intersection');
    for (const value of Object.values(EN)) expect(findBannedWording('en-US', value)).toEqual([]);
    for (const value of Object.values(ES)) expect(findBannedWording('es-MX', value)).toEqual([]);
  });
});
