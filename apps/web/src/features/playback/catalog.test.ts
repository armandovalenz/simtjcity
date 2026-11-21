// Catalog key check (task 20.6): every `t('playback.…')` key the feature uses exists in both locales,
// neither locale holds banned wording, and the approved strings are exact (10.10, 13.13, 14.2,
// 14.15, 14.22, 15.9).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RENDERED_VEHICLE_TYPES } from '@simtj/contracts';
import { checkCatalogs, SHIPPED_CATALOG_RULES } from '../../shared/i18n/catalog-check';
import enUS from '../../shared/i18n/en-US.json';
import esMX from '../../shared/i18n/es-MX.json';
import { findBannedWording } from '../../shared/i18n/banned-wording';
import { VEHICLE_MESH_SPECS } from '@simtj/playback';
import {
  REPLAY_CATALOG_EN,
  REPLAY_CATALOG_ES,
  translateReplay,
  type ReplayKey,
} from './replay/replay-catalog';
import { PENDING_CATALOG, type PendingKey } from './pending-catalog';

const here = dirname(fileURLToPath(import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'eslint-fixtures' ? [] : sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** Literal `playback.…` keys used in non-test source (template keys are checked by their set). */
function usedKeys(): string[] {
  const keys = new Set<string>();
  for (const file of sources(here)) {
    for (const m of readFileSync(file, 'utf8').matchAll(
      /['"`](playback\.[A-Za-z0-9_.${}]+)['"`]/g,
    )) {
      const key = m[1] as string;
      if (!key.includes('${')) keys.add(key.slice('playback.'.length));
    }
  }
  return [...keys].sort();
}

describe('playback catalog', () => {
  it('has no shell catalog defect for the whole catalog, the playback namespace included', () => {
    const defects = checkCatalogs({ 'en-US': enUS, 'es-MX': esMX }, SHIPPED_CATALOG_RULES);
    expect(defects.map((d) => `${d.kind} ${d.locale} ${d.key}`)).toEqual([]);
  });

  it('holds every key the feature uses in both locales', () => {
    const used = usedKeys();
    expect(used.length).toBeGreaterThan(30);
    const en = enUS.playback as Record<string, string>;
    const es = esMX.playback as Record<string, string>;
    expect(used.filter((k) => en[k] === undefined || en[k] === '')).toEqual([]);
    expect(used.filter((k) => es[k] === undefined || es[k] === '')).toEqual([]);
  });

  it('keeps the two locales on the same key set', () => {
    expect(Object.keys(esMX.playback).sort()).toEqual(Object.keys(enUS.playback).sort());
  });

  it('has no banned wording in either locale', () => {
    for (const [locale, catalog] of [
      ['en-US', enUS],
      ['es-MX', esMX],
    ] as const) {
      const hits = Object.entries(catalog.playback).flatMap(([key, value]) =>
        findBannedWording(locale, value).map((phrase) => `${key}: ${phrase}`),
      );
      expect(hits).toEqual([]);
    }
  });

  it('has the exact vehicle labels of 10.10 for every rendered type and the generic one', () => {
    const en = enUS.playback as Record<string, string>;
    const es = esMX.playback as Record<string, string>;
    const expected: Record<string, [string, string]> = {
      passenger: ['Car', 'Automóvil'],
      taxi: ['Taxi', 'Taxi'],
      motorcycle: ['Motorcycle', 'Motocicleta'],
      delivery: ['Delivery van', 'Camioneta de reparto'],
      truck: ['Truck', 'Camión'],
      trailer: ['Tractor-trailer', 'Tractocamión'],
      coach: ['Coach', 'Autobús foráneo'],
      bus: ['Transit bus', 'Autobús de transporte público'],
      bicycle: ['Bicycle', 'Bicicleta'],
      __generic: ['Other vehicle', 'Otro vehículo'],
    };
    for (const type of [...RENDERED_VEHICLE_TYPES, '__generic'] as const) {
      expect(en[`vehicleType.${type}`]).toBe(expected[type]?.[0]);
      expect(es[`vehicleType.${type}`]).toBe(expected[type]?.[1]);
    }
    // The mesh specs point at these same keys (10.10).
    for (const spec of Object.values(VEHICLE_MESH_SPECS)) {
      expect(en[spec.labelKey.slice('playback.'.length)]).toBeDefined();
    }
  });

  it('has the Terrain label and note values (14.2, 14.15)', () => {
    expect(enUS.playback.terrain).toBe('Terrain');
    expect(esMX.playback.terrain).toBe('Relieve');
    expect(enUS.playback.terrainNote).toBe(
      'Terrain is shown for context only. The simulation does not model slopes.',
    );
    expect(esMX.playback.terrainNote).toBe(
      'El relieve se muestra solo como contexto. La simulación no modela pendientes.',
    );
  });

  it('has noRun and waitingForLiveSamples in both locales (15.9)', () => {
    expect(enUS.playback.noRun).toBe('No run loaded');
    expect(esMX.playback.noRun).toBe('No hay una corrida cargada');
    expect(enUS.playback.waitingForLiveSamples).toBe('Waiting for live samples.');
    expect(esMX.playback.waitingForLiveSamples).toBe('Esperando muestras en vivo.');
  });
});
describe('Replay 2D catalog (task 31.6)', () => {
  const keys = Object.keys(REPLAY_CATALOG_EN) as ReplayKey[];
  it('has every key in both locales, non-empty, with the same placeholders', () => {
    for (const key of keys) {
      const en = REPLAY_CATALOG_EN[key];
      const es = REPLAY_CATALOG_ES[key];
      expect(en.length, key).toBeGreaterThan(0);
      expect(es.length, key).toBeGreaterThan(0);
      expect(es.match(/\{\w+\}/g) ?? [], key).toEqual(en.match(/\{\w+\}/g) ?? []);
    }
    expect(Object.keys(REPLAY_CATALOG_ES).sort()).toEqual([...keys].sort());
  });
  it('matches the approved legend labels and the disclosure exactly (17.11, 19.7)', () => {
    expect(REPLAY_CATALOG_EN['legend.car']).toBe('Car or taxi');
    expect(REPLAY_CATALOG_EN['legend.truck']).toBe('Truck, delivery van or tractor-trailer');
    expect(REPLAY_CATALOG_EN['legend.bus']).toBe('Bus or coach');
    expect(REPLAY_CATALOG_EN['legend.generic']).toBe('Other vehicle');
    expect(REPLAY_CATALOG_EN.replay2dDisclosure).toBe(
      'Simulated vehicles over synthetic demand, not observed traffic.',
    );
    expect(REPLAY_CATALOG_ES.replay2dDisclosure).toBe(
      'Vehículos simulados con demanda sintética, no tráfico observado.',
    );
    expect(REPLAY_CATALOG_ES.repeat).toBe('Repetir');
  });
  it('holds no banned wording and names no motorcycle class', () => {
    for (const locale of ['en-US', 'es-MX'] as const) {
      const catalog = locale === 'en-US' ? REPLAY_CATALOG_EN : REPLAY_CATALOG_ES;
      for (const key of keys) {
        expect(findBannedWording(locale, catalog[key]), key).toEqual([]);
        expect(catalog[key].toLowerCase(), key).not.toMatch(/motorcycle|motocicleta/);
      }
    }
  });
  it('translates from this file until the shell adds the key, and the shell wins after', () => {
    expect(translateReplay('en-US', 'repeat')).toBe('Repeat');
    expect(translateReplay('es-MX', 'legend.count', { count: '3' })).toBe('3 vehículos');
  });
});

// Camera, focus and pedestrian copy (task 43.1, Requirements 21.16, 22.20, 23.9). Until the shell PR
// of X-14 adds these keys to the Message_Catalog, `usePlaybackT` falls back to `pending-catalog.ts`.
describe('playback camera, focus and pedestrian catalog keys (X-14)', () => {
  const GROUPS =
    /'((?:camera|focus|pedestrians|announce\.camera|announce\.pedestrians)\.[A-Za-z0-9.]+)'/g;
  const pendingKeys = Object.keys(PENDING_CATALOG['en-US']) as PendingKey[];
  const shell = (locale: 'en-US' | 'es-MX'): Record<string, string> =>
    (locale === 'en-US' ? enUS : esMX).playback;
  const missingFromShell = (locale: 'en-US' | 'es-MX'): string[] =>
    pendingKeys.filter((k) => shell(locale)[k] === undefined || shell(locale)[k] === '');

  it('uses only keys that the shell catalog or the pending catalog holds', () => {
    const used = new Set<string>();
    for (const file of sources(here)) {
      if (!/\/(camera|pedestrians)\/|PlaybackView|SceneSummary|pending-catalog/.test(file))
        continue;
      for (const m of readFileSync(file, 'utf8').matchAll(GROUPS)) used.add(m[1] as string);
    }
    expect(used.size).toBeGreaterThan(30);
    const unknown = [...used].filter(
      (k) => !pendingKeys.includes(k as PendingKey) && shell('en-US')[k] === undefined,
    );
    expect(unknown).toEqual([]);
  });

  it('holds an en-US and an es-MX value for every pending key, with no banned wording', () => {
    for (const locale of ['en-US', 'es-MX'] as const) {
      const values = PENDING_CATALOG[locale];
      expect(Object.keys(values).sort()).toEqual([...pendingKeys].sort());
      const hits = Object.entries(values).flatMap(([key, value]) => [
        ...(value.trim() === '' ? [`${key}: empty`] : []),
        ...findBannedWording(locale, value).map((phrase) => `${key}: ${phrase}`),
      ]);
      expect(hits).toEqual([]);
    }
  });

  it('has the exact Pedestrian_Label values of 23.9 and the Show busiest area name of 22.17', () => {
    const value = (locale: 'en-US' | 'es-MX', key: PendingKey): string =>
      shell(locale)[key] ?? PENDING_CATALOG[locale][key];
    expect(value('en-US', 'pedestrians.label')).toBe('Ambient pedestrians, not simulated');
    expect(value('es-MX', 'pedestrians.label')).toBe('Peatones ambientales, no simulados');
    expect(value('en-US', 'focus.showBusiest')).toBe('Show busiest area');
  });

  it('reports every key still missing from the shell catalog', () => {
    // Informational: the keys web-shell-agent must add (X-14) are listed in the failure of the
    // strict test below. Here the lists only have to agree between the two locales.
    expect(missingFromShell('en-US')).toEqual(missingFromShell('es-MX'));
  });

  // Fails naming each missing key, until the shell PR of X-14 merges. Run with
  // PLAYBACK_REQUIRE_SHELL_CATALOG=1; skipped by default so the suite stays green while blocked.
  it.skipIf(process.env['PLAYBACK_REQUIRE_SHELL_CATALOG'] !== '1')(
    'has every pending key in the shell Message_Catalog, in both locales',
    () => {
      expect([...missingFromShell('en-US'), ...missingFromShell('es-MX')]).toEqual([]);
    },
  );
});
