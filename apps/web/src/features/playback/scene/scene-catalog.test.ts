// Catalog check for 3d-sumo-scene (task 9.7, Requirements 16.6, 17.4). The strings are held in
// `scene-catalog.ts` until the shell PR of request X-01 adds them to `src/shared/i18n/*.json`;
// this test checks the local catalog and lists what the shell still lacks.
import { describe, expect, it } from 'vitest';
import { findBannedWording } from '../../../shared/i18n/banned-wording';
import enUS from '../../../shared/i18n/en-US.json';
import esMX from '../../../shared/i18n/es-MX.json';
import { SCENE_CATALOG_EN, SCENE_CATALOG_ES, translateScene, type SceneKey } from './scene-catalog';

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
] as const satisfies readonly SceneKey[];

const keys = Object.keys(SCENE_CATALOG_EN) as SceneKey[];

describe('scene catalog', () => {
  it('has every design key and the head appearance labels in both locales, non-empty', () => {
    for (const key of DESIGN_KEYS) {
      expect(SCENE_CATALOG_EN[key].length, `${key} en-US`).toBeGreaterThan(0);
      expect(SCENE_CATALOG_ES[key].length, `${key} es-MX`).toBeGreaterThan(0);
    }
    expect(Object.keys(SCENE_CATALOG_ES).sort()).toEqual([...keys].sort());
  });

  it('keeps the same placeholders in both locales', () => {
    for (const key of keys) {
      const placeholders = (s: string): string[] => s.match(/\{\w+\}/g) ?? [];
      expect(placeholders(SCENE_CATALOG_ES[key]), key).toEqual(placeholders(SCENE_CATALOG_EN[key]));
    }
  });

  it('uses no Banned_Wording_List phrase in either locale (16.6)', () => {
    for (const locale of ['en-US', 'es-MX'] as const) {
      const catalog = locale === 'en-US' ? SCENE_CATALOG_EN : SCENE_CATALOG_ES;
      for (const key of keys)
        expect(findBannedWording(locale, catalog[key]), `${locale} ${key}`).toEqual([]);
    }
  });

  it('uses road segment and intersection in copy, never edge or junction (glossary)', () => {
    for (const key of keys) {
      expect(SCENE_CATALOG_EN[key].toLowerCase(), key).not.toMatch(/\b(edge|junction)\b/);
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

  it('translates from this file until the shell adds a key, with placeholders', () => {
    expect(translateScene('en-US', 'scene.legendTitle')).toBe('Vehicles');
    expect(translateScene('es-MX', 'scene.laneSummary', { lanes: '4', junctions: '2' })).toBe(
      '4 carriles en 2 intersecciones',
    );
  });

  it('reports the keys the shell catalog still lacks (request X-01)', () => {
    const shell = { 'en-US': enUS.playback, 'es-MX': esMX.playback } as Record<
      string,
      Record<string, string>
    >;
    const missing = keys.filter(
      (k) => shell['en-US']?.[k] === undefined || shell['es-MX']?.[k] === undefined,
    );
    // Every missing key is served by this file, so the UI never shows a raw key.
    for (const key of missing) {
      expect(
        translateScene('en-US', key, {
          lanes: '1',
          junctions: '1',
          count: '1',
          layer: 'x',
          label: 'x',
          red: '0',
          yellow: '0',
          green: '0',
          off: '0',
          unknown: '0',
        }),
      ).not.toBe(`playback.${key}`);
    }
  });
});
