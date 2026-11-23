// Catalog check for the Loading_Overlay (Requirement 26.12): both locales, same keys and placeholders,
// no Banned_Wording_List phrase, and the sizes of the shipped model files come from the manifest.
import { describe, expect, it } from 'vitest';
import { findBannedWording } from '../../../shared/i18n/banned-wording';
import enUS from '../../../shared/i18n/en-US.json';
import esMX from '../../../shared/i18n/es-MX.json';
import { peopleLibraryBytes, vehicleLibraryBytes } from '../models/model-bytes';
import {
  FLAVOUR_KEYS,
  LOADING_CATALOG_EN,
  LOADING_CATALOG_ES,
  translateLoading,
  type LoadingKey,
} from './loading-catalog';

const keys = Object.keys(LOADING_CATALOG_EN) as LoadingKey[];

describe('loading catalog', () => {
  it('has the same keys and placeholders in both locales, all non-empty', () => {
    expect(Object.keys(LOADING_CATALOG_ES).sort()).toEqual([...keys].sort());
    const placeholders = (s: string): string[] => s.match(/\{\w+\}/g) ?? [];
    for (const key of keys) {
      expect(LOADING_CATALOG_EN[key].length, key).toBeGreaterThan(0);
      expect(LOADING_CATALOG_ES[key].length, key).toBeGreaterThan(0);
      expect(placeholders(LOADING_CATALOG_ES[key]), key).toEqual(
        placeholders(LOADING_CATALOG_EN[key]),
      );
    }
  });

  it('uses no Banned_Wording_List phrase', () => {
    for (const key of keys) {
      expect(findBannedWording('en-US', LOADING_CATALOG_EN[key]), key).toEqual([]);
      expect(findBannedWording('es-MX', LOADING_CATALOG_ES[key]), key).toEqual([]);
    }
  });

  it('has 12 to 16 flavour lines', () => {
    expect(FLAVOUR_KEYS.length).toBeGreaterThanOrEqual(12);
    expect(FLAVOUR_KEYS.length).toBeLessThanOrEqual(16);
  });

  it('serves the keys from this file until the shell adds them, never a raw key', () => {
    const shell = { 'en-US': enUS.playback, 'es-MX': esMX.playback } as Record<
      string,
      Record<string, string>
    >;
    for (const key of keys.filter((k) => shell['en-US']?.[k] === undefined)) {
      expect(translateLoading('en-US', key, { loaded: '1', total: '2', percent: '3' })).not.toBe(
        `playback.${key}`,
      );
    }
    expect(translateLoading('es-MX', 'loading.bytes', { loaded: '1.0', total: '3.3' })).toBe(
      '1.0 de 3.3 MB',
    );
  });
});

describe('model sizes from the manifest (26.2)', () => {
  it('knows the bytes of the vehicle library and of a people subset with the dog', () => {
    const vehicles = vehicleLibraryBytes();
    expect(vehicles).not.toBeNull();
    expect(vehicles as number).toBeGreaterThan(1_000_000);
    expect(peopleLibraryBytes([{ file: 'mpfb-p01-girl-4.glb' }], true)).toBe(593_268 + 117_280);
    expect(peopleLibraryBytes([{ file: 'missing.glb' }], false)).toBeNull();
  });
});
