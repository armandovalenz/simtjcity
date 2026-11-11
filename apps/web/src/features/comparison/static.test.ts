// Feature static checks (task 16.5). Source-level rules of the comparison Feature_Module, checked
// on the TypeScript AST. Each rule is also run on a small bad snippet, so it cannot pass vacuously.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PERMISSIONS } from '@simtj/contracts';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { BANNED_WORDING } from '../../shared';
import { COMPARISON_MESSAGE_KEYS } from './catalog-keys';

const HERE = dirname(fileURLToPath(import.meta.url));
const ARITHMETIC = new Set([
  ts.SyntaxKind.PlusToken,
  ts.SyntaxKind.MinusToken,
  ts.SyntaxKind.AsteriskToken,
  ts.SyntaxKind.SlashToken,
  ts.SyntaxKind.PercentToken,
  ts.SyntaxKind.AsteriskAsteriskToken,
]);
/** Names of stored numbers: a metric, a delta, a Finding value or a demand total. */
const STORED_NUMBER =
  /\b(delta|deltaPercent|baseline|candidate|metric|finding|odTotals\w*|unrounded)\b/u;
const BANNED = new Set(
  [...BANNED_WORDING['en-US'], ...BANNED_WORDING['es-MX']].map((p) => p.toLowerCase()),
);

function parse(name: string, source: string): ts.SourceFile {
  return ts.createSourceFile(
    name,
    source,
    ts.ScriptTarget.Latest,
    true,
    name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}
function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (c) => {
    walk(c, visit);
  });
}

export function findViolations(name: string, source: string): string[] {
  const out: string[] = [];
  const file = parse(name, source);
  const isFormat = /model\/format\.ts$/u.test(name);
  walk(file, (n) => {
    if (ts.isCallExpression(n)) {
      const callee = n.expression.getText(file);
      if (callee === 'fetch' || /(^|\.)fetch$/u.test(callee)) out.push(`${name}: fetch()`);
      if (!isFormat && /^Math\./u.test(callee))
        out.push(`${name}: ${callee} outside model/format.ts`);
      if (/^(useParams|useSearchParams)$/u.test(callee)) {
        // A role is never read from the route; the parent text decides below.
        if (/role/iu.test(n.parent.getText(file))) out.push(`${name}: role from the route`);
      }
    }
    if (ts.isPropertyAccessExpression(n)) {
      const text = n.getText(file);
      if (/^(localStorage|sessionStorage)\b/u.test(text)) out.push(`${name}: storage access`);
      if (/^(data|body|result|response|json)\.role$/u.test(text))
        out.push(`${name}: role from a response`);
      if (n.name.text === 'PERMISSION_MATRIX') out.push(`${name}: PERMISSION_MATRIX copy`);
    }
    if (ts.isIdentifier(n) && n.text === 'PERMISSION_MATRIX')
      out.push(`${name}: PERMISSION_MATRIX`);
    if (ts.isStringLiteral(n)) {
      if (/^simtj-(admin|scenario-admin|scenario-runner|player)$/u.test(n.text)) {
        out.push(`${name}: role literal "${n.text}"`);
      }
      if (BANNED.has(n.text.toLowerCase())) out.push(`${name}: declared banned phrase "${n.text}"`);
    }
    if (ts.isBinaryExpression(n) && !isFormat && ARITHMETIC.has(n.operatorToken.kind)) {
      const textual = [n.left, n.right].some(
        (o) => ts.isStringLiteralLike(o) || ts.isTemplateExpression(o),
      );
      const stored =
        STORED_NUMBER.test(n.left.getText(file)) || STORED_NUMBER.test(n.right.getText(file));
      if (!textual && stored)
        out.push(`${name}: arithmetic on a stored number: ${n.getText(file)}`);
    }
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) {
      const spec = ts.isImportDeclaration(n) ? n.moduleSpecifier : n.moduleSpecifier;
      if (spec !== undefined && ts.isStringLiteral(spec)) {
        if (/(^|\/)(editor|playback|realtime)(\/|$)/u.test(spec.text)) {
          out.push(`${name}: sibling feature import "${spec.text}"`);
        }
        if (/(^|\/)app(\/|$)/u.test(spec.text) && spec.text.startsWith('.')) {
          out.push(`${name}: src/app import "${spec.text}"`);
        }
      }
    }
  });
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
  describe('feature static checks (9.4, 14.6, 16.20, 17.5, 17.17)', () => {
    const files = sourceFiles(HERE);

    it('finds the feature sources', () => {
      expect(files.length).toBeGreaterThan(25);
    });

    it('the feature sources have no violation', () => {
      const violations = files.flatMap((f) =>
        findViolations(relative(HERE, f), readFileSync(f, 'utf8')),
      );
      expect(violations).toEqual([]);
    });

    it.each([
      ['fetch', "const r = await fetch('/x');", 'fetch()'],
      ['storage', "const r = localStorage.getItem('role');", 'storage access'],
      ['role from a response', 'const role = data.role;', 'role from a response'],
      ['grant table', 'const m = PERMISSION_MATRIX;', 'PERMISSION_MATRIX'],
      ['role literal', "const r = 'simtj-admin';", 'role literal'],
      ['banned phrase array', "const p = ['will reduce', 'proves'];", 'declared banned phrase'],
      ['arithmetic on a delta', 'const x = entry.delta * 2;', 'arithmetic on a stored number'],
      [
        'arithmetic on a total',
        'const x = a.odTotalsByVehicleClass.bus + 1;',
        'arithmetic on a stored number',
      ],
      ['Math outside format', 'const x = Math.round(y);', 'outside model/format.ts'],
      ['sibling import', "import x from '../playback/PlaybackView';", 'sibling feature import'],
      ['app import', "import x from '../../app/testing';", 'src/app import'],
    ] as const)('flags %s', (_name, code, expected) => {
      expect(findViolations('views/x.ts', code).join('\n')).toContain(expected);
    });

    it('allows Math and arithmetic inside model/format.ts and string concatenation elsewhere', () => {
      expect(findViolations('model/format.ts', 'const x = Math.abs(delta) * 2;')).toEqual([]);
      expect(findViolations('views/x.ts', "const x = 'baseline ' + y;")).toEqual([]);
    });

    it('uses only GET and POST (14.4)', () => {
      const endpoints = readFileSync(join(HERE, 'api', 'endpoints.ts'), 'utf8');
      const methods = [...endpoints.matchAll(/method:\s*'([A-Z]+)'/gu)].map((m) => m[1]);
      expect(methods.length).toBeGreaterThan(0);
      expect(methods.every((m) => m === 'GET' || m === 'POST')).toBe(true);
    });

    it('every catalog key the sources read is in the key list', () => {
      const listed = new Set<string>(COMPARISON_MESSAGE_KEYS);
      const used = new Set<string>();
      for (const f of files) {
        for (const m of readFileSync(f, 'utf8').matchAll(/'(comparison\.[A-Za-z0-9_.]+)'/gu)) {
          // `comparison.create` and `comparison.view` are permission names, not catalog keys.
          if (m[1] !== undefined && !(PERMISSIONS as readonly string[]).includes(m[1]))
            used.add(m[1]);
        }
      }
      expect([...used].filter((k) => !listed.has(k))).toEqual([]);
    });
  });
});
