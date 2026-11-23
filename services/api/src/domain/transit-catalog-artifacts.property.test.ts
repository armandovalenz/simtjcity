import fc from 'fast-check';
import {
  transitCatalogRoutesDisplayKey,
  transitCatalogTerminalsDisplayKey,
} from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { TRANSIT_CATALOG_ROLES, resolveTransitCatalogKey } from './artifacts.js';

const version = fc.stringMatching(/^[0-9a-f]{12}$/).map((h) => `transit-catalog-${h}`);

describe('transit catalog role to key mapping', () => {
  it('Property: every allowed role maps to its Key_Builder key for any valid version', () => {
    fc.assert(
      fc.property(version, fc.constantFrom(...TRANSIT_CATALOG_ROLES), (v, role) => {
        const r = resolveTransitCatalogKey(v, role);
        const expected =
          role === 'transitRoutes'
            ? transitCatalogRoutesDisplayKey({ catalogVersion: v })
            : transitCatalogTerminalsDisplayKey({ catalogVersion: v });
        expect(r).toEqual({ ok: true, key: expected });
        if (r.ok) expect(r.key.startsWith(`transit/catalogs/${v}/display/`)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it('Property: any role outside the allowlist is VALIDATION_ERROR', () => {
    fc.assert(
      fc.property(
        version,
        fc
          .string({ maxLength: 40 })
          .filter((s) => !(TRANSIT_CATALOG_ROLES as readonly string[]).includes(s)),
        (v, role) => {
          expect(resolveTransitCatalogKey(v, role)).toEqual({
            ok: false,
            code: 'VALIDATION_ERROR',
          });
        },
      ),
      { numRuns: 100 },
    );
  });

  it('Property: a version off the pattern is SERVICE_UNAVAILABLE and never yields a key', () => {
    fc.assert(
      fc.property(
        fc
          .option(fc.string({ maxLength: 60 }), { nil: undefined })
          .filter((s) => s === undefined || !/^transit-catalog-[0-9a-f]{12}$/.test(s)),
        fc.constantFrom(...TRANSIT_CATALOG_ROLES),
        (v, role) => {
          expect(resolveTransitCatalogKey(v, role)).toEqual({
            ok: false,
            code: 'SERVICE_UNAVAILABLE',
          });
        },
      ),
      { numRuns: 100 },
    );
  });
});
