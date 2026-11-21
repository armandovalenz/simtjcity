// @vitest-environment node
// Task 23.6: the Message_Catalog scan of Requirement 27.14. Every entry that names the default
// demand carries "synthetic" (en-US) and "sintética" (es-MX), and no default-demand entry presents
// the demand as observed, measured or typical traffic.
import { describe, expect, it } from 'vitest';
import en from '../i18n/en-US.json';
import es from '../i18n/es-MX.json';
const EN: Readonly<Record<string, string>> = en;
const ES: Readonly<Record<string, string>> = es;
const NAMING = [
  'editor.defaultDemand.heading',
  'editor.defaultDemand.building',
  'editor.defaultDemand.failed',
  'editor.defaultDemand.absent',
  'editor.defaultDemand.ready',
  'editor.defaultDemand.loading',
  'editor.defaultDemand.assumptionsHeading',
  'editor.defaultDemand.odHeading',
  'editor.createScenario.demandOptionDefault',
  'editor.demandSwitch.currentDefault',
] as const;
describe('Feature: 2d-editor default demand Message_Catalog (Requirement 27.14)', () => {
  it.each(NAMING)('%s says synthetic / sintética', (key) => {
    expect(EN[key], key).toMatch(/synthetic/i);
    expect(ES[key], key).toMatch(/sint[ée]tic/i);
  });
  it('no default-demand entry calls the demand observed, measured or typical', () => {
    const keys = Object.keys(EN).filter(
      (k) => k.startsWith('editor.defaultDemand.') || NAMING.includes(k as never),
    );
    expect(keys.length).toBeGreaterThanOrEqual(NAMING.length);
    for (const key of keys) {
      expect(EN[key], key).not.toMatch(/\b(observed|measured|typical|real traffic)\b/i);
      expect(ES[key], key).not.toMatch(
        /\b(observad[oa]s?|medid[oa]s?|típic[oa]s?|tráfico real)\b/i,
      );
    }
  });
});
