// Feature: 2d-editor, task 6.1: static checks over src/**. Shared helpers and schemas live in
// @simtj/contracts and @simtj/geospatial; this package must not redeclare them (Req 17.25).
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SRC = new URL('./', import.meta.url);

function sourceFiles(dir: URL): URL[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const child = new URL(entry.isDirectory() ? `${entry.name}/` : entry.name, dir);
    if (entry.isDirectory()) return sourceFiles(child);
    return entry.name.endsWith('.ts') && entry.name !== 'static.test.ts' ? [child] : [];
  });
}

const FORBIDDEN: readonly [string, RegExp][] = [
  ['function operationTargetKey', /\bfunction\s+operationTargetKey\b/],
  [
    'mergeCandidateOperations declaration',
    /\b(?:function|const|let|var)\s+mergeCandidateOperations\b/,
  ],
  [
    'local BaseTransitRouteSchema',
    /\b(?:const|let|var|function|class|type|interface)\s+BaseTransitRouteSchema\b/,
  ],
  [
    'local RoadsFeatureCollectionSchema',
    /\b(?:const|let|var|function|class|type|interface)\s+RoadsFeatureCollectionSchema\b/,
  ],
];

describe('Feature: 2d-editor static checks', () => {
  it('finds source files to scan', () => {
    expect(sourceFiles(SRC).length).toBeGreaterThan(10);
  });

  for (const [label, pattern] of FORBIDDEN) {
    it(`declares no ${label} under src/**`, () => {
      const offenders = sourceFiles(SRC)
        .filter((file) => pattern.test(readFileSync(file, 'utf8')))
        .map((file) => file.pathname);
      expect(offenders).toEqual([]);
    });
  }
});
