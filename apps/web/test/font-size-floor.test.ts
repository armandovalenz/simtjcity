// WCAG 1.4.4 / 1.4.12: no fixed sub-12px text and no px-based fontSize in app source.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(tsx?|css)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

describe('font size floor', () => {
  it('has no text-[Npx] below 12px and no px fontSize in src', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/text-\[(\d+(?:\.\d+)?)px\]/g)) {
        if (Number(m[1]) < 12) offenders.push(`${file}: ${m[0]}`);
      }
      if (/fontSize:\s*['"][\d.]+px['"]/.test(text)) offenders.push(`${file}: px fontSize`);
    }
    expect(offenders).toEqual([]);
  });
});
