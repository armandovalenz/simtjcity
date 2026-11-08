import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Static guard for requirements 17.2, 29.13 and 29.14: product code never scans a
// table and never deletes a specific S3 object version.
const SRC = fileURLToPath(new URL('../src', import.meta.url));

const FORBIDDEN: readonly { readonly label: string; readonly pattern: RegExp }[] = [
  { label: 'ScanCommand', pattern: /\bScanCommand\b/ },
  { label: 'paginateScan', pattern: /\bpaginateScan\b/ },
  { label: 'DeleteObjectVersion-style call', pattern: /\bDeleteObjectVersion\w*\b/ },
  { label: 'VersionId on a request', pattern: /\bVersionId\s*:/ },
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|mts|js|mjs)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

export function violations(text: string): string[] {
  const code = stripComments(text);
  return FORBIDDEN.filter(({ pattern }) => pattern.test(code)).map(({ label }) => label);
}

describe('no table scan and no version delete under src/ (17.2, 29.13, 29.14)', () => {
  it('finds source files to check', () => {
    expect(sourceFiles(SRC).length).toBeGreaterThan(10);
    expect(sourceFiles(SRC).some((f) => f.includes('adapters/aws'))).toBe(true);
  });

  it('no source file imports or uses ScanCommand, paginateScan, or a DeleteObjectVersion-style call', () => {
    const found = sourceFiles(SRC).flatMap((file) =>
      violations(readFileSync(file, 'utf8')).map((v) => `${file}: ${v}`),
    );
    expect(found).toEqual([]);
  });

  it('the detector catches each forbidden form (so a pass above means something)', () => {
    expect(violations("import { ScanCommand } from '@aws-sdk/lib-dynamodb';")).toContain(
      'ScanCommand',
    );
    expect(violations("import { paginateScan } from '@aws-sdk/client-dynamodb';")).toContain(
      'paginateScan',
    );
    expect(violations('new DeleteObjectVersionCommand({})')).toContain(
      'DeleteObjectVersion-style call',
    );
    expect(violations("{ Key: 'a', VersionId: 'v1' }")).toContain('VersionId on a request');
  });

  it('ignores mentions in comments', () => {
    expect(violations('// never ScanCommand\n/* paginateScan */ const a = 1;')).toEqual([]);
  });
});
