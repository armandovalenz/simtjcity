import { describe, expect, it } from 'vitest';
import { findBannedWording } from '../../../shared/i18n/banned-wording';
import {
  SELECTION_CATALOG_EN,
  SELECTION_CATALOG_ES,
  translateSelection,
  type SelectionKey,
} from './selection-catalog';

describe('selection catalog', () => {
  it('has the same keys and {placeholders} in both locales and no empty string', () => {
    expect(Object.keys(SELECTION_CATALOG_ES).sort()).toEqual(
      Object.keys(SELECTION_CATALOG_EN).sort(),
    );
    const holes = (s: string): string[] =>
      [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort();
    for (const key of Object.keys(SELECTION_CATALOG_EN) as SelectionKey[]) {
      expect(SELECTION_CATALOG_EN[key].trim(), key).not.toBe('');
      expect(SELECTION_CATALOG_ES[key].trim(), key).not.toBe('');
      expect(holes(SELECTION_CATALOG_ES[key]), key).toEqual(holes(SELECTION_CATALOG_EN[key]));
    }
  });

  it('has no banned wording', () => {
    for (const [locale, catalog] of [
      ['en-US', SELECTION_CATALOG_EN],
      ['es-MX', SELECTION_CATALOG_ES],
    ] as const) {
      const hits = Object.entries(catalog).flatMap(([key, value]) =>
        findBannedWording(locale, value).map((phrase) => `${key}: ${phrase}`),
      );
      expect(hits).toEqual([]);
    }
  });

  it('uses the product words and never the code words in user-facing copy', () => {
    expect(translateSelection('en-US', 'selection.kind.edge')).toBe('road segment');
    expect(translateSelection('en-US', 'selection.kind.junction')).toBe('intersection');
    expect(translateSelection('en-US', 'selection.kind.signal')).toBe('traffic signal');
    expect(translateSelection('es-MX', 'selection.kind.edge')).toBe('tramo de calle');
    expect(translateSelection('es-MX', 'selection.kind.junction')).toBe('intersección');
    expect(translateSelection('es-MX', 'selection.kind.signal')).toBe('semáforo');
    const all = [...Object.values(SELECTION_CATALOG_EN), ...Object.values(SELECTION_CATALOG_ES)];
    for (const text of all) expect(text).not.toMatch(/\b(edge|junction|tls|tlLogic)\b/i);
  });

  it('labels congestion as simulated and synthetic', () => {
    expect(SELECTION_CATALOG_EN['selection.card.simulated']).toMatch(/simulated/i);
    expect(SELECTION_CATALOG_EN['selection.card.simulated']).toMatch(/synthetic/i);
    expect(SELECTION_CATALOG_ES['selection.card.simulated']).toMatch(/simulado/i);
    expect(SELECTION_CATALOG_ES['selection.card.simulated']).toMatch(/sintétic/i);
  });
});
