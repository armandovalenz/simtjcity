// @vitest-environment node
// Task 19.2: every editor Message_Catalog key exists, non-empty, in en-US and es-MX with the same
// placeholders, and the requirement tables of 2d-editor (Requirements 17 to 25 list the key with
// both values) match the catalogs exactly. The keys the shell catalog does not hold yet live in the
// feature catalog (`./i18n`) and are the G-05 request to web-shell-agent; the es-MX values still need
// the fluent-speaker review of A-13.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import enShell from '../../shared/i18n/en-US.json';
import esShell from '../../shared/i18n/es-MX.json';
import { EDITOR_MESSAGE_KEYS, LOCAL_EDITOR_KEYS, SHELL_EDITOR_KEYS } from './catalog-keys';
import enLocal from './i18n/en-US.json';
import esLocal from './i18n/es-MX.json';

type Flat = Readonly<Record<string, string>>;
const flatShell = (catalog: { editor: Record<string, string> }): Flat =>
  Object.fromEntries(Object.entries(catalog.editor).map(([k, v]) => [`editor.${k}`, v]));
const EN: Flat = { ...flatShell(enShell), ...enLocal };
const ES: Flat = { ...flatShell(esShell), ...esLocal };
const placeholders = (s: string): string[] =>
  [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as string).sort();

const REQUIREMENTS = readFileSync(
  new URL('../../../../../.kiro/specs/2d-editor/requirements.md', import.meta.url),
  'utf8',
);
const TABLE_ROWS = [
  ...REQUIREMENTS.matchAll(/^\| `(editor\.[A-Za-z0-9_.]+)` \| (.*?) \| (.*?) \|\s*$/gm),
].map((m) => ({ key: m[1] as string, en: m[2] as string, es: m[3] as string }));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !name.includes('.test.') ? [path] : [];
  });
}

describe('Feature: 2d-editor Message_Catalog keys (task 19.2)', () => {
  it('lists every key once, shell and feature keys apart', () => {
    expect(new Set(EDITOR_MESSAGE_KEYS).size).toBe(EDITOR_MESSAGE_KEYS.length);
    for (const key of LOCAL_EDITOR_KEYS)
      expect(SHELL_EDITOR_KEYS as readonly string[]).not.toContain(key);
  });

  it.each(EDITOR_MESSAGE_KEYS)(
    '%s has a value in both locales with the same placeholders',
    (key) => {
      const en = EN[key];
      const es = ES[key];
      expect(en, `en-US ${key}`).toBeTruthy();
      expect(es, `es-MX ${key}`).toBeTruthy();
      expect(placeholders(es ?? '')).toEqual(placeholders(en ?? ''));
    },
  );

  it('the feature catalog has the same keys in both locales', () => {
    expect(Object.keys(esLocal).sort()).toEqual(Object.keys(enLocal).sort());
  });

  it('every requirement table row matches the catalogs in both locales', () => {
    expect(TABLE_ROWS.length).toBeGreaterThan(140);
    const mismatches = TABLE_ROWS.filter(
      (row) => EN[row.key] !== row.en || ES[row.key] !== row.es,
    ).map(
      (row) =>
        `${row.key}: en "${EN[row.key] ?? '∅'}" vs "${row.en}"; es "${ES[row.key] ?? '∅'}" vs "${row.es}"`,
    );
    expect(mismatches).toEqual([]);
  });

  it('every literal editor key in the feature source is listed', () => {
    const dir = new URL('.', import.meta.url).pathname;
    const keys = new Set<string>(EDITOR_MESSAGE_KEYS);
    const missing: string[] = [];
    for (const file of sourceFiles(dir)) {
      const source = readFileSync(file, 'utf8');
      // Keys are passed to `t(...)` or stored in `key:`/`reasonKey:` slots; log event names are not keys.
      for (const m of source.matchAll(
        /(?:\bt\(|key: |reasonKey: |Key: |messageKey: )\s*'(editor\.[A-Za-z0-9_.]+)'/g,
      )) {
        if (!keys.has(m[1] as string)) missing.push(`${file}: ${m[1] as string}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('no value says "edge" or "junction" to the user (glossary exception 1)', () => {
    // Requirement 20's table words this one value "the study area edge" (the box side, not a SUMO
    // edge). It is quoted as written and reported with the G-05 request; the shell catalog check
    // will flag it when the key moves there, so the wording needs a requirements decision.
    const KNOWN = new Set(['editor.zones.error.GATEWAY_EDGE_NOT_ON_BOUNDARY']);
    for (const [key, value] of Object.entries(enLocal)) {
      if (KNOWN.has(key)) continue;
      expect(value.replace(/\{\w+\}/g, ''), key).not.toMatch(/\b(edge|junction)s?\b/i);
    }
    expect(enLocal['editor.zones.error.GATEWAY_EDGE_NOT_ON_BOUNDARY']).toContain('study area edge');
  });
});
