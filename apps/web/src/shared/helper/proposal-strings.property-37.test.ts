// Property 37: Proposal strings exist in both locales.
// Validates: Requirements 17.15, 17.49
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import enUS from '../i18n/en-US.json';
import esMX from '../i18n/es-MX.json';

const PREFIX = 'proposal.';
const keysOf = (helper: Record<string, string>): string[] =>
  Object.keys(helper)
    .filter((k) => k.startsWith(PREFIX))
    .sort();
const placeholders = (text: string): string[] =>
  [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort();
const NETWORK_TERM = /\b(edges?|junctions?)\b/i;
// Spanish uses the same product vocabulary: no "arista", "borde" or "nodo" for a road segment.
const NETWORK_TERM_ES = /\b(aristas?|bordes?|nodos?)\b/i;

const en = enUS.helper as Record<string, string>;
const es = esMX.helper as Record<string, string>;
const keys = keysOf(en);

describe('Property 37: Proposal strings exist in both locales', () => {
  it('Property 37 has the same helper.proposal.* key set in en-US and es-MX (Validates: Requirements 17.49)', () => {
    expect(keys.length).toBeGreaterThan(30);
    expect(keysOf(es)).toEqual(keys);
  });

  it('Property 37 keeps every placeholder, and never says edge or junction (Validates: Requirements 17.15, 17.49)', () => {
    fc.assert(
      fc.property(fc.constantFrom(...keys), (key) => {
        const a = en[key] ?? '';
        const b = es[key] ?? '';
        expect(a).not.toBe('');
        expect(b).not.toBe('');
        expect(placeholders(b)).toEqual(placeholders(a));
        expect(NETWORK_TERM.test(a)).toBe(false);
        expect(NETWORK_TERM.test(b)).toBe(false);
        expect(NETWORK_TERM_ES.test(b)).toBe(false);
      }),
      { numRuns: 100 },
    );
  });

  it('Property 37 keeps the fixed notices (Validates: Requirements 17.15, 17.64)', () => {
    expect(en['proposal.notSimulated']).toBe('Not simulated. No predicted results.');
    expect(en['proposal.notSimulatedAccepted']).toBe(
      'Not simulated. Run the simulation to see results.',
    );
    expect(en['proposal.notSaved']).toContain('Reloading the page removes it');
    expect(es['proposal.notSaved']).toContain('recargar');
  });
});
