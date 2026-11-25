import { describe, expect, it } from 'vitest';
import { SHIPPED_CATALOGS } from '../i18n/i18n';
import { SUPPORTED_LOCALES } from '../i18n/locale';
import { CREDITS, CREDIT_GROUPS } from './credits';

describe('CREDITS', () => {
  it('has unique ids and names', () => {
    expect(new Set(CREDITS.map((c) => c.id)).size).toBe(CREDITS.length);
    expect(new Set(CREDITS.map((c) => c.name)).size).toBe(CREDITS.length);
  });
  it('gives every credit a licence, an https URL and a known group', () => {
    for (const c of CREDITS) {
      expect(c.licence.trim()).not.toBe('');
      expect(new URL(c.url).protocol).toBe('https:');
      expect(CREDIT_GROUPS).toContain(c.group);
    }
  });
  it('has a translated role in every locale for every credit', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const about = SHIPPED_CATALOGS[locale]['about'] ?? {};
      for (const c of CREDITS) expect(about[`role_${c.id}`], `${locale} ${c.id}`).toBeTruthy();
    }
  });
  it('credits the products the repo uses', () => {
    const names = CREDITS.map((c) => c.name);
    for (const expected of [
      'Eclipse SUMO',
      'OpenStreetMap',
      'MapLibre GL JS',
      'Three.js',
      'React',
    ]) {
      expect(names).toContain(expected);
    }
  });
});
