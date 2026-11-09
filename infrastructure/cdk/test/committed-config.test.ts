// Feature: infrastructure-security, task 3.12 — committed configuration scan.
//
// Structural guards on the committed `cdk.json` and the `lib/**` TypeScript
// source. These do not call `loadConfig`; they assert the two things the design
// says "`test/committed-config.test.ts` enforces": that no `tileApiKey` value is
// committed anywhere in `cdk.json` or baked into `lib/**`, and that `cdk.json`
// carries no context key whose name contains `admin` (case-insensitive, 14.56).
//
// _Requirements: 14.56, 21.18, 21.19, 21.26_

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/** Absolute path to the `lib/` source directory. */
const LIB_DIR = fileURLToPath(new URL('../lib', import.meta.url));

/** Recursively list every `.ts` file under `dir`, excluding `*.test.ts`. */
function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listSourceFiles(full));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      out.push(full);
    }
  }
  return out;
}

/** The raw committed `cdk.json` text and its parsed form. */
const CDK_JSON_PATH = fileURLToPath(new URL('../cdk.json', import.meta.url));
const CDK_JSON_TEXT = readFileSync(CDK_JSON_PATH, 'utf8');
const CDK_JSON = JSON.parse(CDK_JSON_TEXT) as {
  context: { environments: Record<string, Record<string, unknown>> };
};

/**
 * Walk a JSON value and collect every object key name encountered, at any depth.
 * Array indices are not keys and are skipped.
 */
function collectKeyNames(value: unknown, into: string[]): void {
  if (Array.isArray(value)) {
    for (const item of value) collectKeyNames(item, into);
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      into.push(key);
      collectKeyNames(child, into);
    }
  }
}

describe('committed cdk.json — forbidden keys', () => {
  it('declares no context key whose name contains "admin" (case-insensitive)', () => {
    const names: string[] = [];
    collectKeyNames(CDK_JSON, names);

    const offenders = names.filter((name) => name.toLowerCase().includes('admin'));
    expect(offenders).toEqual([]);
  });

  it('declares no tileApiKey anywhere in the context tree', () => {
    const names: string[] = [];
    collectKeyNames(CDK_JSON, names);

    expect(names).not.toContain('tileApiKey');
    // Belt and suspenders: the literal must not appear in the raw text either.
    expect(CDK_JSON_TEXT).not.toMatch(/tileApiKey/);
  });

  it('keeps every committed env block within the allowed non-secret shape', () => {
    // No secret-looking values are committed: no hosted zone IDs are required,
    // and the only keys present are plain config. This asserts the two env
    // blocks exist and carry no `tileApiKey`/`admin`-named entry of their own.
    const { dev, demo } = CDK_JSON.context.environments;
    for (const block of [dev, demo]) {
      expect(block).toBeDefined();
      const keys = Object.keys(block ?? {}).map((k) => k.toLowerCase());
      expect(keys).not.toContain('tileapikey');
      expect(keys.some((k) => k.includes('admin'))).toBe(false);
    }
  });
});

describe('lib/** source — no tileApiKey value baked in', () => {
  it('contains no committed tileApiKey literal assignment in lib source', () => {
    const files = listSourceFiles(LIB_DIR);
    expect(files.length).toBeGreaterThan(0);

    // `lib/config.ts` legitimately mentions the `tileApiKey` *key name* (in
    // `CONTEXT_KEYS`, the resolver and its doc comments). What must never appear
    // is an actual assigned value — a quoted string on the right of a
    // `tileApiKey` assignment or object property. This pattern matches
    // `tileApiKey: 'something'` or `tileApiKey = "something"` with a non-empty,
    // non-UNSET literal.
    const assignedValue = /tileApiKey\s*[:=]\s*(['"`])(?!UNSET\1)[^'"`]+\1/;

    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      if (assignedValue.test(text)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});
