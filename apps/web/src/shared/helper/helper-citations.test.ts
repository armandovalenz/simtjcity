// Citation display: every contract citation type has a label key, in both locales.
import { describe, expect, it } from 'vitest';
import { citationDisplay } from './helper-citations';
import { CITATIONS } from './testing-citations';
import en from '../i18n/en-US.json';
import es from '../i18n/es-MX.json';
describe('citationDisplay', () => {
  it.each(CITATIONS)('maps $type to a key present in both locales', (citation) => {
    const d = citationDisplay(citation);
    const en_ = en as Record<string, Record<string, string>>;
    const es_ = es as Record<string, Record<string, string>>;
    const short = d.key.replace('helper.', '');
    expect(en_['helper']?.[short]).toBeTypeOf('string');
    expect(es_['helper']?.[short]).toBeTypeOf('string');
  });
  it('gives distinct list keys', () => {
    expect(new Set(CITATIONS.map((c) => citationDisplay(c).listKey)).size).toBe(CITATIONS.length);
  });
});
