// Drift comparison for `check:generated` (Requirement 16.6; design "Generation
// pipeline and drift check", "Build and drift check failures"). Lists the
// generated files of a tree and compares two trees byte for byte.
//
// Generated files fall in groups that are compared in order:
//   1. `schema/` and `python/src/simtj_contracts/_generated/`
//   2. generated fixtures (`fixtures/invalid/<contract>/bound-*.json`, which
//      covers `bound-*.recipe.json` and `bound-*.expected.json`, DC-23)
//   3. `fixtures/parity/` (added with the parity steps, task 16)
// A difference in group 1 stops the comparison, because later groups are
// derived from it.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface GeneratedGroup {
  readonly name: string;
  /** Directories, relative to the tree root, that hold the group's files. */
  readonly roots: readonly string[];
  /** True when a `/`-separated path relative to the tree root belongs to the group. */
  readonly includes: (path: string) => boolean;
  /** When the group drifted, later groups are not compared (their content derives from it). */
  readonly stopOnDrift: boolean;
}

const PY_GENERATED = 'python/src/simtj_contracts/_generated/';
const BOUND_FIXTURE = /^fixtures\/invalid\/[^/]+\/bound-[^/]+\.json$/;

export const GENERATED_GROUPS: readonly GeneratedGroup[] = Object.freeze([
  {
    name: 'schema and Python models',
    roots: ['schema', PY_GENERATED.slice(0, -1)],
    includes: (path: string) =>
      (path.startsWith('schema/') || path.startsWith(PY_GENERATED)) &&
      !path.split('/').includes('__pycache__'),
    stopOnDrift: true,
  },
  {
    name: 'generated fixtures',
    roots: ['fixtures/invalid'],
    includes: (path: string) => BOUND_FIXTURE.test(path),
    stopOnDrift: false,
  },
]);

export const DRIFT_HINT = 'Run `pnpm --filter @simtj/contracts build` and commit the result.';

/** Every file under `root/dir`, as `/`-separated paths relative to `root`, sorted. */
function walkFiles(root: string, dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(join(root, dir));
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries.sort()) {
    const rel = `${dir}/${entry}`;
    if (statSync(join(root, rel)).isDirectory()) out.push(...walkFiles(root, rel));
    else out.push(rel);
  }
  return out;
}

/** The files of `group` present in the tree at `root`, sorted. */
export function listGroupFiles(root: string, group: GeneratedGroup): string[] {
  const files = new Set<string>();
  for (const dir of group.roots) {
    for (const path of walkFiles(root, dir)) if (group.includes(path)) files.add(path);
  }
  return [...files].sort();
}

/**
 * `DRIFT` lines for one group: `changed` when bytes differ, `missing` when the
 * generated file is not in the committed tree, `extra` when a committed file
 * is no longer generated. Sorted by path.
 */
export function diffGroup(
  generatedRoot: string,
  committedRoot: string,
  group: GeneratedGroup,
): string[] {
  const generated = listGroupFiles(generatedRoot, group);
  const committed = new Set(listGroupFiles(committedRoot, group));
  const lines: { path: string; line: string }[] = [];
  for (const path of generated) {
    if (!committed.has(path)) {
      lines.push({ path, line: `DRIFT missing ${path}` });
      continue;
    }
    committed.delete(path);
    const a = readFileSync(join(generatedRoot, path));
    const b = readFileSync(join(committedRoot, path));
    if (!a.equals(b)) lines.push({ path, line: `DRIFT changed ${path}` });
  }
  for (const path of committed) lines.push({ path, line: `DRIFT extra ${path}` });
  return lines.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0)).map((l) => l.line);
}

/**
 * Compares the groups in order. A drifted group with `stopOnDrift` ends the
 * comparison; otherwise every group's lines are returned.
 */
export function diffTrees(
  generatedRoot: string,
  committedRoot: string,
  groups: readonly GeneratedGroup[] = GENERATED_GROUPS,
): string[] {
  const lines: string[] = [];
  for (const group of groups) {
    const groupLines = diffGroup(generatedRoot, committedRoot, group);
    lines.push(...groupLines);
    if (groupLines.length > 0 && group.stopOnDrift) break;
  }
  return lines;
}
