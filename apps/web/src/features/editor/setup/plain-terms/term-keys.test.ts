import { describe, expect, it } from 'vitest';
import { SHIPPED_CATALOGS, translate } from '../../../../shared/i18n/i18n';
import { PLAIN_TERM_KEYS, TECHNICAL_TERMS, type PlainTermId } from './term-keys';
const ids = Object.keys(PLAIN_TERM_KEYS) as PlainTermId[];
describe('Plain_Term table (R2.1, R2.9)', () => {
  for (const locale of ['en-US', 'es-MX'] as const) {
    it(`${locale}: every Plain_Term resolves and differs from its Technical_Term`, () => {
      for (const id of ids) {
        const text = translate(SHIPPED_CATALOGS[locale], PLAIN_TERM_KEYS[id]);
        expect(text, id).not.toBe(PLAIN_TERM_KEYS[id]);
        for (const technical of TECHNICAL_TERMS[id][locale]) {
          expect(text.toLowerCase(), `${id} vs ${technical}`).not.toBe(technical.toLowerCase());
        }
      }
    });
  }
});
