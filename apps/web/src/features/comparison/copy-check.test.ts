// Copy check (task 16.2, Requirements 11.8, 16.23). No catalog value of the `comparison` or
// `evaluation` namespace, and no string literal of the feature, contains a phrase of the
// Banned_Wording_List (causal or predictive claims). The list and the matcher both come from the
// shell; nothing is copied here.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { BANNED_WORDING, findBannedPhrases } from '../../shared';
import enUS from '../../shared/i18n/en-US.json';
import esMX from '../../shared/i18n/es-MX.json';
import type { Locale } from '../../shared/i18n/locale';
import { buildNotices } from './model/notices';
import { translatorFor } from './testing/i18n';

type Namespaced = Record<string, Record<string, string>>;
const CATALOGS: Readonly<Record<Locale, Namespaced>> = {
  'en-US': enUS,
  'es-MX': esMX,
};
const LOCALES: readonly Locale[] = ['en-US', 'es-MX'];

/** Catalog values that contain a phrase of the locale's part of the list. */
export function catalogViolations(catalogs: Readonly<Record<Locale, Namespaced>>): string[] {
  const out: string[] = [];
  for (const locale of LOCALES) {
    for (const ns of ['comparison', 'evaluation']) {
      for (const [key, text] of Object.entries(catalogs[locale][ns] ?? {})) {
        const found = findBannedPhrases(text, BANNED_WORDING[locale]);
        if (found.length > 0) out.push(`${locale} ${ns}.${key}: ${found.join(', ')}`);
      }
    }
  }
  return out;
}

/** String literals of a source text, with the phrases of either locale they contain. */
export function literalViolations(fileName: string, source: string): string[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const phrases = [...BANNED_WORDING['en-US'], ...BANNED_WORDING['es-MX']];
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      const found = findBannedPhrases(node.text, phrases);
      if (found.length > 0) out.push(`${fileName}: "${node.text}" contains ${found.join(', ')}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'testing' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/u.test(entry.name) && !/\.test\.tsx?$/u.test(entry.name) ? [path] : [];
  });
}

describe('Feature: scenario-comparison', () => {
  describe('copy check (11.8, 16.23)', () => {
    it('no value of the comparison or evaluation namespace has a banned phrase', () => {
      expect(catalogViolations(CATALOGS)).toEqual([]);
    });

    it('catches a banned phrase in either locale and ignores the other locale', () => {
      const bad = {
        'en-US': { comparison: { x: 'Closing the road will reduce delay' }, evaluation: {} },
        'es-MX': {
          comparison: { y: 'Esto mejorará el tránsito' },
          evaluation: { z: 'This causes delay' },
        },
      };
      expect(catalogViolations(bad)).toEqual([
        'en-US comparison.x: will reduce',
        'es-MX comparison.y: mejorará',
      ]);
    });

    it('no string literal in the feature has a banned phrase', () => {
      const here = dirname(fileURLToPath(import.meta.url));
      const files = sourceFiles(here);
      expect(files.length).toBeGreaterThan(20);
      expect(files.flatMap((f) => literalViolations(f, readFileSync(f, 'utf8')))).toEqual([]);
    });

    it('the literal scan finds a banned phrase in a string, a template and JSX text attribute value', () => {
      expect(literalViolations('a.ts', "const a = 'this proves it';")).toHaveLength(1);
      expect(literalViolations('a.ts', 'const a = `this will improve ${x} flow`;')).toHaveLength(1);
      expect(literalViolations('a.ts', "const a = 'segment length';")).toEqual([]);
    });

    it('the DEMAND banner passes in both locales', () => {
      for (const locale of LOCALES) {
        const t = translatorFor(locale);
        const [banner] = buildNotices({
          comparisonKind: 'DEMAND',
          limitations: [],
          comparisonRunIds: [],
          disclosures: [],
        } as never);
        expect(banner?.kind).toBe('DEMAND_BANNER');
        const text = t(banner?.key ?? 'comparison.demandBanner', banner?.params);
        expect(text.length).toBeGreaterThan(20);
        expect(findBannedPhrases(text, BANNED_WORDING[locale])).toEqual([]);
      }
    });
  });
});
