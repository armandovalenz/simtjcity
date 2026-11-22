// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { LOCAL_CATALOGS } from '../../i18n/editor-messages';
import { PLAIN_TERM_KEYS, TECHNICAL_TERMS, type PlainTermId } from './term-keys';
const ids = Object.keys(PLAIN_TERM_KEYS) as PlainTermId[];
describe('Plain_Term table (R2.1, R2.9)', () => {
  for (const locale of ['en-US', 'es-MX'] as const) {
    it(`${locale}: every Plain_Term resolves and differs from its Technical_Term`, () => {
      for (const id of ids) {
        const text = LOCAL_CATALOGS[locale][PLAIN_TERM_KEYS[id]];
        expect(text, id).toBeTruthy();
        for (const technical of TECHNICAL_TERMS[id][locale]) {
          expect(text?.toLowerCase(), `${id} vs ${technical}`).not.toBe(technical.toLowerCase());
        }
      }
    });
  }
  it('the step and map-focus wording never uses the SUMO words in its plain text', () => {
    const banned = /\b(zone|zones|gateway|edge|junction|source|sink|OD matrix|zona|zonas)\b/i;
    for (const locale of ['en-US', 'es-MX'] as const) {
      const cat = LOCAL_CATALOGS[locale];
      const plain = Object.entries(cat).filter(
        ([k]) =>
          /^editor\.setup\.(step|status|summary|todo|blockedBy|stale|announce|term|focus|trips|build|create|entrances|edit|places|area|lead|quick|heading|goTo|continue)/.test(
            k,
          ) && !k.startsWith('editor.setup.technical'),
      );
      expect(plain.length).toBeGreaterThan(60);
      // `{zoneName}` is a placeholder name, not user text.
      const offenders = plain
        .filter(([, v]) => banned.test(v.replace(/\{\w+\}/g, '')))
        .map(([k]) => k);
      expect(offenders, locale).toEqual([]);
    }
  });
  it('keeps the truthfulness labels as they were (product rules 1 and 2)', () => {
    expect(LOCAL_CATALOGS['en-US']['editor.demand.syntheticLabel']).toBe('SYNTHETIC DEMAND');
    expect(LOCAL_CATALOGS['es-MX']['editor.demand.syntheticLabel']).toMatch(/SINTÉTICA|SYNTHETIC/);
    // The setup wording never calls an assumed volume measured or observed.
    for (const locale of ['en-US', 'es-MX'] as const) {
      const text = [
        LOCAL_CATALOGS[locale]['editor.setup.trips.starter.label'],
        LOCAL_CATALOGS[locale]['editor.setup.trips.unit'],
      ].join(' ');
      expect(text).not.toMatch(/measured|observed|medid|observad/i);
    }
  });
});
