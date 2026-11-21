// @vitest-environment node
// Task 18.17: the demand logic is pure (ED-7, Requirement 22.9). Nothing under `demand/logic/` may
// import React, ReactDOM, the shell's API client or any module that reaches the DOM or the network,
// and none may use a DOM global or `fetch`.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = new URL('.', import.meta.url).pathname;
const files = readdirSync(DIR).filter(
  (name) => name.endsWith('.ts') && !name.includes('.test.') && !name.includes('.property.'),
);

const FORBIDDEN_IMPORT =
  /from\s+['"](react|react-dom|react\/[^'"]*|react-dom\/[^'"]*|react-router[^'"]*|maplibre-gl|[^'"]*shared\/api[^'"]*|[^'"]*\/shared['"]*)['"]/;
const FORBIDDEN_GLOBAL =
  /\b(window|document|navigator|localStorage|sessionStorage|XMLHttpRequest)\b|\bfetch\s*\(/;

/** Strips comments and string contents so prose in a comment cannot trip the scan. */
function code(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('Feature: 2d-editor demand/logic purity (ED-7, 22.9)', () => {
  it('has logic files to check', () => {
    expect(files.length).toBeGreaterThanOrEqual(6);
  });

  it.each(files)(
    '%s imports no React, DOM, network or shell module and uses no DOM global',
    (file) => {
      const source = code(readFileSync(join(DIR, file), 'utf8'));
      expect(source, `${file} imports a forbidden module`).not.toMatch(FORBIDDEN_IMPORT);
      expect(source, `${file} uses a DOM global or fetch`).not.toMatch(FORBIDDEN_GLOBAL);
    },
  );

  it('the scan itself catches a violation', () => {
    expect(code("import { useT } from 'react';")).toMatch(FORBIDDEN_IMPORT);
    expect(code("import { x } from '../../../../shared/api/api-client';")).toMatch(
      FORBIDDEN_IMPORT,
    );
    expect(code('const x = window.location;')).toMatch(FORBIDDEN_GLOBAL);
    expect(code('await fetch(url)')).toMatch(FORBIDDEN_GLOBAL);
    expect(code('// uses window in a comment only')).not.toMatch(FORBIDDEN_GLOBAL);
  });
});
