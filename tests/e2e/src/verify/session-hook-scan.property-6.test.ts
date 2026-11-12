import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SESSION_HOOK_MARKERS, findSessionHookMarkers } from './session-hook-scan.js';

describe('Feature: integrated-e2e', () => {
  it('Property 6: Session_Hook markers are found in the right file (Validates: Requirements 2.9)', () => {
    // Feature: integrated-e2e, Property 6: Session_Hook markers are found in the right file
    // @req REQ-INTEGRATED-E2E-02
    const text = fc.stringMatching(/^[a-z0-9 ;(){}=.]{0,60}$/);
    const file = fc.record({ text, marker: fc.option(fc.constantFrom(...SESSION_HOOK_MARKERS), { nil: null }), at: fc.nat(60) });
    fc.assert(
      fc.property(fc.array(file, { maxLength: 8 }), (specs) => {
        const files = specs.map((s, i) => ({
          path: `assets/f${String(i)}.js`,
          text: s.marker === null ? s.text : `${s.text.slice(0, s.at)}${s.marker}${s.text.slice(s.at)}`,
        }));
        const hits = findSessionHookMarkers(files);
        const expected = specs.flatMap((s, i) => (s.marker === null ? [] : [{ file: `assets/f${String(i)}.js`, marker: s.marker }]));
        expect(hits.map((h) => h.file)).toEqual(expected.map((e) => e.file));
        hits.forEach((h, i) => { expect(h.markers).toContain(expected[i]?.marker); });
        if (specs.every((s) => s.marker === null)) expect(hits).toEqual([]);
      }),
    );
  });
});
