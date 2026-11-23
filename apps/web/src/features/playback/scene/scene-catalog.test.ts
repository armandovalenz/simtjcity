// Catalog check for 3d-sumo-scene (task 9.7, Requirements 16.6, 17.4), asserted strictly against the
// shell Message_Catalog (`playback.scene.*` in `src/shared/i18n/*.json`).
import { describe, expect, it } from 'vitest';
import { findBannedWording } from '../../../shared/i18n/banned-wording';
import enUS from '../../../shared/i18n/en-US.json';
import esMX from '../../../shared/i18n/es-MX.json';
import { SHIPPED_CATALOGS, translate } from '../../../shared/i18n/i18n';

const SCENE_CATALOG_EN = enUS.playback as Record<string, string>;
const SCENE_CATALOG_ES = esMX.playback as Record<string, string>;

/** The keys of design "Message_Catalog keys" (without the `playback.` namespace). */
const DESIGN_KEYS = [
  'scene.fallbackNote',
  'scene.roadsUnavailable',
  'scene.geometryInvalid',
  'scene.signalsUnavailable',
  'scene.noSignals',
  'scene.signalsLoading',
  'scene.signalChecksum',
  'scene.signalInvalid',
  'scene.signalSummary',
  'scene.laneSummary',
  'scene.schematicHeads',
  'scene.simulatedNote',
  'scene.switchLanes',
  'scene.switchArrows',
  'scene.switchSignals',
  'scene.legendTitle',
  'scene.noTransit',
  'scene.transitUndetermined',
  'scene.transitNoBus',
  'scene.transitHint',
  'scene.transitHintLink',
  'scene.headAppearance.red',
  'scene.headAppearance.yellow',
  'scene.headAppearance.green',
  'scene.headAppearance.off',
  'scene.headAppearance.unknown',
] as const;

const keys = Object.keys(SCENE_CATALOG_EN).filter((k) => k.startsWith('scene.'));

describe('scene catalog', () => {
  it('has every design key and the head appearance labels in both locales, non-empty', () => {
    for (const key of DESIGN_KEYS) {
      expect((SCENE_CATALOG_EN[key] as string).length, `${key} en-US`).toBeGreaterThan(0);
      expect((SCENE_CATALOG_ES[key] as string).length, `${key} es-MX`).toBeGreaterThan(0);
    }
    expect(
      Object.keys(SCENE_CATALOG_ES)
        .filter((k) => k.startsWith('scene.'))
        .sort(),
    ).toEqual([...keys].sort());
  });

  it('keeps the same placeholders in both locales', () => {
    for (const key of keys) {
      const placeholders = (s: string): string[] => s.match(/\{\w+\}/g) ?? [];
      expect(placeholders(SCENE_CATALOG_ES[key] as string), key).toEqual(
        placeholders(SCENE_CATALOG_EN[key] as string),
      );
    }
  });

  it('uses no Banned_Wording_List phrase in either locale (16.6)', () => {
    for (const locale of ['en-US', 'es-MX'] as const) {
      const catalog = locale === 'en-US' ? SCENE_CATALOG_EN : SCENE_CATALOG_ES;
      for (const key of keys)
        expect(findBannedWording(locale, catalog[key] as string), `${locale} ${key}`).toEqual([]);
    }
  });

  it('uses road segment and intersection in copy, never edge or junction (glossary)', () => {
    for (const key of keys) {
      expect((SCENE_CATALOG_EN[key] as string).toLowerCase(), key).not.toMatch(
        /\b(edge|junction)\b/,
      );
    }
    expect(SCENE_CATALOG_EN['scene.laneSummary']).toContain('intersections');
  });

  it('the es-MX No_Transit_Note and the signals unavailable note match the approved text (17.4, 10.1)', () => {
    expect(SCENE_CATALOG_ES['scene.noTransit']).toBe(
      'No hay líneas de transporte en este escenario',
    );
    expect(SCENE_CATALOG_EN['scene.signalsUnavailable']).toBe(
      'Signal states are not available for this run.',
    );
    expect(SCENE_CATALOG_EN['scene.fallbackNote']).toBe(
      'Simplified view: this network revision does not include the SUMO geometry',
    );
  });

  it('translates through the shell with placeholders', () => {
    expect(translate(SHIPPED_CATALOGS['en-US'], 'playback.scene.legendTitle')).toBe('Vehicles');
    expect(
      translate(SHIPPED_CATALOGS['es-MX'], 'playback.scene.laneSummary', {
        lanes: '4',
        intersections: '2',
      }),
    ).toBe('4 carriles en 2 intersecciones');
  });
});
