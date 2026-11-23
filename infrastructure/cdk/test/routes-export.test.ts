// R-INF-3: the committed `routes.generated.json` equals the export of `lib/routes.ts`.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildRoutesDocument } from '../lib/routes-export.js';
import { ROUTES } from '../lib/routes.js';
describe('routes.generated.json (R-INF-3)', () => {
  it('matches lib/routes.ts', () => {
    const file = fileURLToPath(new URL('../routes.generated.json', import.meta.url));
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(buildRoutesDocument());
  });
  it('has one entry per route method', () => {
    expect(buildRoutesDocument().routes).toHaveLength(
      ROUTES.reduce((n, r) => n + r.methods.length, 0),
    );
  });
});
