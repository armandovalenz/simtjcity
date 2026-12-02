// @vitest-environment node
// Requirement 32.10: the prepared Spín questions of every kind of item, in both locales.
import { describe, expect, it } from 'vitest';
import type { Locale } from '../../../shared';
import { translateLocal, type LocalMessageKey } from '../i18n/editor-messages';
import { ITEM_WORD_KEYS, PROMPT_KEYS, itemPhrase, promptSetFor, promptsFor } from './prompts';
import type { TargetKind } from './menu-model';
const LOCALES: readonly Locale[] = ['en-US', 'es-MX'];
const tFor =
  (locale: Locale) =>
  (key: LocalMessageKey, params?: Readonly<Record<string, string>>): string =>
    translateLocal(locale, key, params);
// A label is what the user sees: a street name, an ID, a zone name. IDs may hold digits.
const LABEL = 'Paseo 5 de Mayo b-12';
const CASES: ReadonlyArray<{ kind: TargetKind; signalized: boolean }> = [
  { kind: 'edge', signalized: false },
  { kind: 'junction', signalized: false },
  { kind: 'junction', signalized: true },
  { kind: 'stop', signalized: false },
  { kind: 'route', signalized: false },
  { kind: 'zone', signalized: false },
  { kind: 'desireLine', signalized: false },
];
// Words that ask for a predicted outcome of something nobody has simulated.
const PREDICTION =
  /predict|forecast|will |would |expected|improve|how much|percent|%|pronóstic|predic|cuánto|mejor|porcentaje/i;
describe('Feature: 2d-editor Spín prompts (Requirement 32.10)', () => {
  it.each(LOCALES)('every kind has 3 to 5 prompts, each naming the item (%s)', (locale) => {
    const t = tFor(locale);
    for (const { kind, signalized } of CASES) {
      const prompts = promptsFor(t, kind, LABEL, signalized);
      expect(prompts.length, `${kind} ${String(signalized)}`).toBeGreaterThanOrEqual(3);
      expect(prompts.length).toBeLessThanOrEqual(5);
      for (const p of prompts) {
        expect(p.text, p.key).toContain(itemPhrase(t, kind, LABEL));
        expect(p.text).toContain(LABEL);
        expect(p.text).not.toMatch(/\{\w+\}/);
      }
      expect(new Set(prompts.map((p) => p.text)).size).toBe(prompts.length);
    }
  });
  it.each(LOCALES)(
    'no number beyond the label, and no request for a predicted outcome (%s)',
    (locale) => {
      const t = tFor(locale);
      for (const { kind, signalized } of CASES) {
        for (const p of promptsFor(t, kind, LABEL, signalized)) {
          const withoutLabel = p.text.split(LABEL).join('');
          expect(withoutLabel, p.key).not.toMatch(/\d/);
          expect(withoutLabel, p.key).not.toMatch(PREDICTION);
        }
      }
    },
  );
  it.each(LOCALES)('never says edge or junction to the user (%s)', (locale) => {
    const t = tFor(locale);
    for (const { kind, signalized } of CASES) {
      for (const p of promptsFor(t, kind, 'x', signalized)) {
        expect(p.text).not.toMatch(/\b(edge|junction)s?\b/i);
      }
    }
  });
  it('names each kind by its user-facing word', () => {
    const en = tFor('en-US');
    expect(itemPhrase(en, 'edge', 'Calle Segunda')).toBe('road segment Calle Segunda');
    expect(itemPhrase(en, 'junction', 'b')).toBe('intersection b');
    expect(itemPhrase(en, 'stop', 'stop-a')).toBe('bus stop stop-a');
    expect(itemPhrase(en, 'zone', 'Zona Río')).toBe('zone Zona Río');
    const es = tFor('es-MX');
    expect(itemPhrase(es, 'edge', 'Calle Segunda')).toBe('tramo de calle Calle Segunda');
    expect(itemPhrase(es, 'junction', 'b')).toBe('intersección b');
    expect(itemPhrase(es, 'stop', 'stop-a')).toBe('parada de autobús stop-a');
  });
  it('writes the owner-approved questions for a road segment and a signalized intersection', () => {
    const en = tFor('en-US');
    expect(promptsFor(en, 'edge', 'Calle Segunda').map((p) => p.text)).toEqual([
      'Explain road segment Calle Segunda: lanes, speed limit and direction.',
      'Propose making road segment Calle Segunda one-way in the opposite direction.',
      'Which transit routes use road segment Calle Segunda?',
      'What edits could reduce delay around road segment Calle Segunda? Propose options I can review.',
    ]);
    expect(
      promptsFor(en, 'junction', 'b', true)
        .map((p) => p.text)
        .slice(0, 3),
    ).toEqual([
      'Explain the signal timing at intersection b.',
      'Propose a new green time for the main phases at intersection b within the allowed cycle.',
      'Propose removing the traffic signal at intersection b.',
    ]);
  });
  it('uses the signal set only for an intersection with a signal', () => {
    expect(promptSetFor('junction', true)).toBe('signal');
    expect(promptSetFor('junction', false)).toBe('junction');
    expect(promptSetFor('edge', true)).toBe('edge');
  });
  it('every key exists in both catalogs with the same placeholders', () => {
    const keys = [...Object.values(PROMPT_KEYS).flat(), ...Object.values(ITEM_WORD_KEYS)];
    for (const key of keys) {
      const en = translateLocal('en-US', key, { item: '<i>' });
      const es = translateLocal('es-MX', key, { item: '<i>' });
      expect(en).not.toBe(key);
      expect(es).not.toBe(key);
    }
  });
});
describe('Feature: 2d-editor Spín prompts for a bus route (#308)', () => {
  it('names the route by its user-facing name in both locales', () => {
    expect(promptSetFor('route', false)).toBe('route');
    expect(promptsFor(tFor('en-US'), 'route', 'Ruta 5').map((p) => p.text)).toEqual([
      'Explain bus route Ruta 5: which road segments it uses and how often it runs.',
      'Which bus stops does bus route Ruta 5 serve, in order?',
      'Propose headway changes for bus route Ruta 5 for me to review.',
    ]);
    expect(promptsFor(tFor('es-MX'), 'route', 'Ruta 5')[0]?.text).toBe(
      'Explica la ruta de autobús Ruta 5: qué tramos de calle usa y con qué frecuencia pasa.',
    );
  });
});
