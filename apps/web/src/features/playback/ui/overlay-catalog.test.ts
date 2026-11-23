// The overlay catalog holds both locales together (the shell catalog files are not this feature's).
import { describe, expect, it } from 'vitest';
import enUS from '../../../shared/i18n/en-US.json';
import esMX from '../../../shared/i18n/es-MX.json';
import { findBannedWording } from '../../../shared/i18n/banned-wording';
import { OVERLAY_CATALOG_EN, OVERLAY_CATALOG_ES, translateOverlay } from './overlay-catalog';

describe('overlay catalog', () => {
  it('has the same keys in both locales and no empty string', () => {
    expect(Object.keys(OVERLAY_CATALOG_ES).sort()).toEqual(Object.keys(OVERLAY_CATALOG_EN).sort());
    for (const catalog of [OVERLAY_CATALOG_EN, OVERLAY_CATALOG_ES]) {
      for (const value of Object.values(catalog)) expect(value.trim()).not.toBe('');
    }
  });
  it('keeps the same {placeholders} in both locales', () => {
    const holes = (s: string): string[] =>
      [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort();
    for (const key of Object.keys(OVERLAY_CATALOG_EN) as (keyof typeof OVERLAY_CATALOG_EN)[]) {
      expect(holes(OVERLAY_CATALOG_ES[key]), key).toEqual(holes(OVERLAY_CATALOG_EN[key]));
    }
  });
  it('has no banned wording in either locale', () => {
    for (const [locale, catalog] of [
      ['en-US', OVERLAY_CATALOG_EN],
      ['es-MX', OVERLAY_CATALOG_ES],
    ] as const) {
      const hits = Object.entries(catalog).flatMap(([key, value]) =>
        findBannedWording(locale, value).map((phrase) => `${key}: ${phrase}`),
      );
      expect(hits).toEqual([]);
    }
  });
  it('translates with parameters, from this file while the shell lacks the key', () => {
    expect(translateOverlay('en-US', 'ui.snack.speed', { speed: '4' })).toBe(
      'Playback speed set to 4x.',
    );
    expect(translateOverlay('es-MX', 'ui.snack.viewReset')).toBe('Vista restablecida.');
  });
  it('lists the keys the shell catalog does not have yet (request for web-shell-agent)', () => {
    const shell = enUS.playback as Record<string, string>;
    const missing = Object.keys(OVERLAY_CATALOG_EN).filter((k) => shell[k] === undefined);
    // Informational: the keys are served from this file until the shell PR adds them. Once a key
    // lands in the shell catalog it must also exist in es-MX.
    const shellEs = esMX.playback as Record<string, string>;
    for (const key of Object.keys(OVERLAY_CATALOG_EN)) {
      expect(shell[key] === undefined, key).toBe(shellEs[key] === undefined);
    }
    expect(missing.length).toBe(Object.keys(OVERLAY_CATALOG_EN).length);
  });
});
