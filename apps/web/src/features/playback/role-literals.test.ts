// Task 13.5: the role comes only from `useCurrentRole()`; no role literal appears in any non-test
// source under features/playback, `role-gate.ts` included (13.2).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const ROLE_LITERAL = /simtj-admin|simtj-scenario-admin|simtj-scenario-runner|simtj-player/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'eslint-fixtures' ? [] : files(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe('role literals (13.2)', () => {
  it('appear in no non-test file under features/playback', () => {
    const all = files(here);
    expect(all.length).toBeGreaterThan(0);
    const hits = all.filter((f) => ROLE_LITERAL.test(readFileSync(f, 'utf8')));
    expect(hits.map((f) => relative(here, f))).toEqual([]);
  });
});
