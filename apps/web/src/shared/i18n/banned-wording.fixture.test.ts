// @vitest-environment node
// The web Banned_Wording_List must contain every phrase of the contracts fixture (nothing weakened).
// Extra web-only phrases are allowed but pinned here, so a drift is a visible, reviewed change.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BANNED_WORDING } from './banned-wording';
import type { Locale } from './locale';

const fixture = JSON.parse(
  readFileSync(
    new URL(
      '../../../../../packages/contracts/fixtures/wording/banned-wording.json',
      import.meta.url,
    ),
    'utf8',
  ),
) as Record<Locale, string[]>;

// Known web-only phrases the fixture lacks. Open item: contracts-agent should add them.
const WEB_ONLY: Record<Locale, string[]> = { 'en-US': ['will cut'], 'es-MX': [] };

describe('Banned_Wording_List vs contracts fixture', () => {
  for (const locale of ['en-US', 'es-MX'] as const) {
    it(`${locale} contains every fixture phrase`, () => {
      expect(BANNED_WORDING[locale]).toEqual(expect.arrayContaining(fixture[locale]));
    });
    it(`${locale} differs from the fixture only by the known web-only phrases`, () => {
      const extra = BANNED_WORDING[locale].filter((p) => !fixture[locale].includes(p));
      expect(extra).toEqual(WEB_ONLY[locale]);
    });
  }
});
