// Catalog check for the Loading_Overlay (Requirement 26.12), asserted strictly against the shell
// Message_Catalog: both locales, same keys and placeholders, no Banned_Wording_List phrase, and the
// sizes of the shipped model files come from the manifest.
import { describe, expect, it } from 'vitest';
import { findBannedWording } from '../../../shared/i18n/banned-wording';
import enUS from '../../../shared/i18n/en-US.json';
import esMX from '../../../shared/i18n/es-MX.json';
import { SHIPPED_CATALOGS, translate } from '../../../shared/i18n/i18n';
import { peopleLibraryBytes, vehicleLibraryBytes } from '../models/model-bytes';
import { FLAVOUR_KEYS } from './flavour-keys';

const EN = enUS.playback as Record<string, string>;
const ES = esMX.playback as Record<string, string>;
const keys = Object.keys(EN).filter((k) => k.startsWith('loading.'));
const placeholders = (s: string): string[] => s.match(/\{\w+\}/g) ?? [];

describe('loading catalog (shell)', () => {
  it('has the loading keys in both locales with the same placeholders, all non-empty', () => {
    expect(keys.length).toBeGreaterThanOrEqual(37);
    expect(
      Object.keys(ES)
        .filter((k) => k.startsWith('loading.'))
        .sort(),
    ).toEqual([...keys].sort());
    for (const key of keys) {
      expect((EN[key] as string).length, key).toBeGreaterThan(0);
      expect((ES[key] as string).length, key).toBeGreaterThan(0);
      expect(placeholders(ES[key] as string), key).toEqual(placeholders(EN[key] as string));
    }
  });
  it('uses no Banned_Wording_List phrase', () => {
    for (const key of keys) {
      expect(findBannedWording('en-US', EN[key] as string), key).toEqual([]);
      expect(findBannedWording('es-MX', ES[key] as string), key).toEqual([]);
    }
  });
  it('has 12 to 16 flavour lines, every one in the shell catalog', () => {
    expect(FLAVOUR_KEYS.length).toBeGreaterThanOrEqual(12);
    expect(FLAVOUR_KEYS.length).toBeLessThanOrEqual(16);
    for (const key of FLAVOUR_KEYS) {
      expect(EN[key.slice('playback.'.length)], key).toBeTruthy();
      expect(ES[key.slice('playback.'.length)], key).toBeTruthy();
    }
  });
  it('translates through the shell with placeholders, never a raw key', () => {
    expect(
      translate(SHIPPED_CATALOGS['es-MX'], 'playback.loading.bytes', {
        loaded: '1.0',
        total: '3.3',
      }),
    ).toBe('1.0 de 3.3 MB');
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
