import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BANNED_WORDING } from './banned-wording';
import { checkCatalogs, type CatalogDefect, type CatalogRules } from './catalog-check';
import type { Catalog, Locale } from './locale';

const RULES: CatalogRules = {
  namespaces: ['alpha', 'beta', 'labels'],
  requiredKeys: ['labels.live'],
  requiredValues: { 'en-US': { 'labels.live': 'LIVE' }, 'es-MX': { 'labels.live': 'EN VIVO' } },
  bannedWording: BANNED_WORDING,
};

type Mutable = Record<Locale, Record<string, Record<string, string>>>;

const SAFE_WORDS = ['road segment', 'intersection', 'open', 'save', 'hello', 'tramo', 'mundo'];
const PLACEHOLDERS = ['{a}', '{b}'];
const NAMESPACE_NAMES = ['alpha', 'beta'] as const;

const entry = fc.record({
  key: fc.stringMatching(/^[a-z]{1,8}$/),
  en: fc.array(fc.constantFrom(...SAFE_WORDS), { minLength: 1, maxLength: 4 }),
  es: fc.array(fc.constantFrom(...SAFE_WORDS), { minLength: 1, maxLength: 4 }),
  placeholders: fc.subarray(PLACEHOLDERS),
});

const validCatalogs = fc
  .tuple(
    fc.array(entry, { minLength: 1, maxLength: 5 }),
    fc.array(entry, { minLength: 1, maxLength: 5 }),
  )
  .map(([alpha, beta]): Mutable => {
    const out: Mutable = {
      'en-US': { alpha: {}, beta: {}, labels: { live: 'LIVE' } },
      'es-MX': { alpha: {}, beta: {}, labels: { live: 'EN VIVO' } },
    };
    [alpha, beta].forEach((entries, i) => {
      const ns = NAMESPACE_NAMES[i] ?? 'alpha';
      for (const e of entries) {
        const ph = e.placeholders.join(' ');
        sec(out, 'en-US', ns)[e.key] = `${e.en.join(' ')} ${ph}`.trim();
        sec(out, 'es-MX', ns)[e.key] = `${e.es.join(' ')} ${ph}`.trim();
      }
    });
    return out;
  });

function sec(m: Mutable, locale: Locale, ns: string): Record<string, string> {
  const section = m[locale][ns];
  if (section === undefined) throw new Error(`missing section ${locale}.${ns}`);
  return section;
}

const clone = (m: Mutable): Mutable => structuredClone(m);
const strip = (d: CatalogDefect): Omit<CatalogDefect, 'detail'> => ({
  kind: d.kind,
  locale: d.locale,
  key: d.key,
});
const run = (m: Mutable): Array<Omit<CatalogDefect, 'detail'>> =>
  checkCatalogs(m as Record<Locale, Catalog>, RULES).map(strip);

const caseVariant = (s: string, v: number): string =>
  v === 0 ? s : v === 1 ? s.toUpperCase() : s.charAt(0).toUpperCase() + s.slice(1);

const injection = fc.oneof(
  fc.record({ type: fc.constant('removeEs' as const) }),
  fc.record({ type: fc.constant('removeEn' as const) }),
  fc.record({ type: fc.constant('addEs' as const) }),
  fc.record({ type: fc.constant('addEn' as const) }),
  fc.record({
    type: fc.constant('empty' as const),
    locale: fc.constantFrom('en-US', 'es-MX'),
    blank: fc.constantFrom('', ' ', ' \t '),
  }),
  fc.record({ type: fc.constant('placeholder' as const) }),
  fc.record({ type: fc.constant('namespace' as const), locale: fc.constantFrom('en-US', 'es-MX') }),
  fc.record({
    type: fc.constant('banned' as const),
    locale: fc.constantFrom('en-US', 'es-MX'),
    pick: fc.nat(),
    variant: fc.constantFrom(0, 1, 2),
  }),
  fc.record({
    type: fc.constant('network' as const),
    locale: fc.constantFrom('en-US', 'es-MX'),
    word: fc.constantFrom('edge', 'Edges', 'junction', 'JUNCTIONS'),
  }),
  fc.record({ type: fc.constant('label' as const), locale: fc.constantFrom('en-US', 'es-MX') }),
);

describe('Feature: web-shell-auth', () => {
  // Feature: web-shell-auth, Property 29: The catalog checker reports every injected defect
  it('Property 29: The catalog checker reports every injected defect (Validates: Requirements 6.3, 15.1, 15.2, 15.3, 15.6, 15.18, 15.21)', () => {
    fc.assert(
      fc.property(validCatalogs, injection, fc.nat(), (valid, inj, pick) => {
        expect(run(valid)).toEqual([]);

        const m = clone(valid);
        const keys = Object.keys(m['en-US'].alpha ?? {});
        const key = keys[pick % keys.length] ?? '';
        const full = `alpha.${key}`;
        let expected: Array<Omit<CatalogDefect, 'detail'>>;
        switch (inj.type) {
          case 'removeEs':
            // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
            delete sec(m, 'es-MX', 'alpha')[key];
            expected = [{ kind: 'MISSING_KEY', locale: 'es-MX', key: full }];
            break;
          case 'removeEn':
            // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
            delete sec(m, 'en-US', 'alpha')[key];
            expected = [{ kind: 'EXTRA_KEY', locale: 'es-MX', key: full }];
            break;
          case 'addEs':
            sec(m, 'es-MX', 'alpha')['zzextra'] = 'extra';
            expected = [{ kind: 'EXTRA_KEY', locale: 'es-MX', key: 'alpha.zzextra' }];
            break;
          case 'addEn':
            sec(m, 'en-US', 'alpha')['zzextra'] = 'extra';
            expected = [{ kind: 'MISSING_KEY', locale: 'es-MX', key: 'alpha.zzextra' }];
            break;
          case 'empty':
            sec(m, inj.locale, 'alpha')[key] = inj.blank;
            expected = [{ kind: 'EMPTY_VALUE', locale: inj.locale, key: full }];
            break;
          case 'placeholder':
            sec(m, 'es-MX', 'alpha')[key] = `${sec(m, 'es-MX', 'alpha')[key] ?? ''} {zz}`;
            expected = [{ kind: 'PLACEHOLDER_MISMATCH', locale: 'es-MX', key: full }];
            break;
          case 'namespace':
            delete m[inj.locale]['alpha'];
            expected = [{ kind: 'MISSING_NAMESPACE', locale: inj.locale, key: 'alpha' }];
            break;
          case 'banned': {
            const phrases = BANNED_WORDING[inj.locale];
            const phrase = phrases[inj.pick % phrases.length] ?? '';
            sec(m, inj.locale, 'alpha')[key] =
              `${sec(m, inj.locale, 'alpha')[key] ?? ''} ${caseVariant(phrase, inj.variant)}`;
            expected = [{ kind: 'BANNED_WORDING', locale: inj.locale, key: full }];
            break;
          }
          case 'network':
            sec(m, inj.locale, 'alpha')[key] =
              `${sec(m, inj.locale, 'alpha')[key] ?? ''} ${inj.word}`;
            expected = [{ kind: 'NETWORK_TERM', locale: inj.locale, key: full }];
            break;
          case 'label':
            sec(m, inj.locale, 'labels')['live'] = 'ALIVE';
            expected = [{ kind: 'LABEL_VALUE', locale: inj.locale, key: 'labels.live' }];
            break;
        }
        expect(run(m)).toEqual(expected);
      }),
    );
  });
});
