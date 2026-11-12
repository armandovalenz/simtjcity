import { describe, expect, it } from 'vitest';
import enUS from '../../shared/i18n/en-US.json';
import esMX from '../../shared/i18n/es-MX.json';
import { COMPARISON_MESSAGE_KEYS, EVALUATION_MESSAGE_KEYS } from './catalog-keys';

type Namespaced = Record<string, Record<string, string>>;
const CATALOGS: Readonly<Record<'en-US' | 'es-MX', Namespaced>> = {
  'en-US': enUS,
  'es-MX': esMX,
};

function value(locale: 'en-US' | 'es-MX', key: string): string | undefined {
  const dot = key.indexOf('.');
  return CATALOGS[locale][key.slice(0, dot)]?.[key.slice(dot + 1)];
}
const placeholders = (s: string): string =>
  [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort().join(',');

/** The en-US values the requirements quote, by catalog key. */
const QUOTED_EN: Readonly<Record<string, string>> = {
  'comparison.roleNotice':
    "Your role can't create comparisons. You can open existing comparisons below.",
  'comparison.demandBanner':
    'Demand comparison: the two runs use different synthetic demand. Differences come from the demand assumptions, not from street changes.',
  'comparison.singleSeed':
    'Each run used one random seed ({seed}). Differences may include random variation and are not statistically tested.',
  'comparison.unroutable':
    'Trips that could not be routed: baseline {n}, candidate {m}. Metrics cover routed trips and transit buses only.',
  'comparison.notCompared': 'Not compared',
  'comparison.mismatchLine':
    '{field} differs: baseline {baselineValue}, candidate {candidateValue}',
  'comparison.fields.networkRevisionId': 'road network revision',
  'comparison.fields.demandRevisionId': 'demand revision',
  'comparison.fields.seed': 'random seed',
  'comparison.fields.durationSeconds': 'simulated duration',
  'comparison.fields.sumoVersion': 'SUMO version',
  'comparison.outcome.IMPROVED': 'Better',
  'comparison.outcome.REGRESSED': 'Worse',
  'comparison.outcome.UNCHANGED': 'No change',
  'comparison.percentNotAvailable': 'n/a (baseline is 0)',
  'comparison.source.button': 'Source',
  'comparison.picker.compare': 'Compare',
  'comparison.picker.compareDemand': 'Compare demand revisions',
  'comparison.announce.loaded': 'Comparison loaded: {n} candidates compared',
  'comparison.announce.notCompared': 'Runs not compared: {k} input differences',
  'comparison.list.empty': 'No comparisons yet in this project.',
  'comparison.list.compared': 'Compared',
  'comparison.list.notCompared': 'Not compared',
  'comparison.list.demand': 'Demand comparison',
  'comparison.lineage.aiApproved': 'AI-suggested, approved by user',
  'comparison.lineage.incomplete': 'Lineage incomplete',
  'comparison.demandTotals.trips': '{n} trips',
  'comparison.demandTotals.notInRevision': 'Not in this demand revision',
  'comparison.sentence.higher': 'In this simulation, {metric} was {value} higher than the baseline',
  'comparison.sentence.lower': 'In this simulation, {metric} was {value} lower than the baseline',
  'evaluation.label':
    'AI interpretation of simulated results. Numbers come from the computed comparison.',
  'evaluation.inProgress': 'Evaluation in progress',
  'evaluation.demandKind': 'Demand comparison',
  'evaluation.requestButton': 'Request evaluation',
  'evaluation.requestNotAllowed': "Your role can't request AI evaluations.",
};

/** The es-MX values the requirements fix. */
const FIXED_ES: Readonly<Record<string, string>> = {
  'comparison.roleNotice':
    'Tu rol no puede crear comparaciones. Puedes abrir las comparaciones existentes abajo.',
  'comparison.demandBanner':
    'Comparación de demanda: las dos corridas usan demanda sintética distinta. Las diferencias vienen de los supuestos de demanda, no de cambios viales.',
  'comparison.sentence.higher': 'En esta simulación, {metric} fue {value} mayor que la línea base',
  'comparison.sentence.lower': 'En esta simulación, {metric} fue {value} menor que la línea base',
  'evaluation.requestNotAllowed': 'Tu rol no puede solicitar evaluaciones de IA.',
};

describe('Feature: scenario-comparison', () => {
  describe('catalog keys (11.9, 16.23)', () => {
    const keys = [...COMPARISON_MESSAGE_KEYS, ...EVALUATION_MESSAGE_KEYS];

    it('lists each key once', () => {
      expect(new Set(keys).size).toBe(keys.length);
    });

    it('has every key with a non-empty value and the same placeholders in both locales', () => {
      for (const key of keys) {
        const en = value('en-US', key);
        const es = value('es-MX', key);
        expect(en, `en-US ${key}`).toBeTruthy();
        expect(es, `es-MX ${key}`).toBeTruthy();
        expect(placeholders(en ?? ''), key).toBe(placeholders(es ?? ''));
      }
    });

    it('lists every key of the comparison namespace', () => {
      const all = Object.keys(enUS.comparison).map((k) => `comparison.${k}`);
      expect([...all].sort()).toEqual([...COMPARISON_MESSAGE_KEYS].sort());
    });

    it('lists every key of the evaluation namespace', () => {
      const all = Object.keys(enUS.evaluation).map((k) => `evaluation.${k}`);
      expect([...all].sort()).toEqual([...EVALUATION_MESSAGE_KEYS].sort());
    });
    it('keeps the en-US values the requirements quote', () => {
      for (const [key, text] of Object.entries(QUOTED_EN))
        expect(value('en-US', key), key).toBe(text);
    });

    it('keeps the es-MX values the requirements fix', () => {
      for (const [key, text] of Object.entries(FIXED_ES))
        expect(value('es-MX', key), key).toBe(text);
    });

    it('uses "road segment" and "intersection" in copy, never "edge" or "junction" (shell rule)', () => {
      for (const key of keys) {
        for (const locale of ['en-US', 'es-MX'] as const) {
          expect(value(locale, key) ?? '', `${locale} ${key}`).not.toMatch(
            /\b(edges?|junctions?)\b/iu,
          );
        }
      }
    });
  });
});
