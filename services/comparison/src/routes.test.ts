import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ROUTE_TABLE } from './handler.js';

const SRC = fileURLToPath(new URL('.', import.meta.url));

async function sourceFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = `${dir}${entry.name}`;
    if (entry.isDirectory()) out.push(...(await sourceFiles(`${path}/`)));
    else if (entry.name.endsWith('.ts')) out.push(path);
  }
  return out;
}

describe('Feature: scenario-comparison', () => {
  // Requirement 6.8: no route updates or deletes a result or pointer.
  it('the handler route table has no PUT, PATCH or DELETE', () => {
    expect([...ROUTE_TABLE].sort()).toEqual([
      'GET /comparisons/{comparisonId}',
      'GET /projects/{projectId}/comparisons',
      'POST /comparisons',
    ]);
    expect(ROUTE_TABLE.filter((r) => /^(PUT|PATCH|DELETE)\b/.test(r))).toEqual([]);
  });

  // Requirement 15.4: one permission map; no other file declares a permission string.
  it('the access tests import COMPARISON_ENDPOINT_PERMISSIONS and no other source declares the permission strings', async () => {
    const files = await sourceFiles(SRC);
    const decide = await readFile(`${SRC}access/decide-access.test.ts`, 'utf8');
    expect(decide).toContain('COMPARISON_ENDPOINT_PERMISSIONS');
    const offenders: string[] = [];
    for (const file of files) {
      if (file.endsWith('/http/endpoints.ts') || file.endsWith('.test.ts')) continue;
      const text = await readFile(file, 'utf8');
      if (/['"`]comparison\.(create|view)['"`]/.test(text)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});
