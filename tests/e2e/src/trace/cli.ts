import { buildTraceMatrix } from './matrix.js';
import { checkStale, renderMatrixJson, renderMatrixMd } from './render.js';
import { isTestFile, parseRequirementHeadings, type RequirementDef } from './requirements.js';
import { extractReqTags, type ReqTag } from './tags.js';

/** Filesystem port: repository-relative POSIX paths, `listFiles` returns every file in sorted order. */
export interface TraceFs {
  listFiles(): readonly string[];
  read(path: string): string;
  readOptional(path: string): string | null;
}

export interface TraceRun {
  readonly exitCode: 0 | 1;
  readonly stdout: readonly string[];
  readonly stderr: readonly string[];
  /** Files to write when not in --check mode: repository-relative path -> text. */
  readonly writes: Readonly<Record<string, string>>;
}

export const MATRIX_JSON = 'tests/e2e/traceability/matrix.json';
export const MATRIX_MD = 'tests/e2e/traceability/matrix.md';

export function runTrace(fs: TraceFs, check: boolean): TraceRun {
  const files = [...fs.listFiles()].sort();
  const defs: RequirementDef[] = [];
  for (const f of files) {
    const m = /^\.kiro\/specs\/([^/]+)\/requirements\.md$/.exec(f);
    if (m) defs.push(...parseRequirementHeadings(m[1] as string, f, fs.read(f)));
  }
  const tags: ReqTag[] = [];
  for (const f of files) if (isTestFile(f)) tags.push(...extractReqTags(f, fs.read(f)));
  const { matrix, unmappedP0, unknownTags } = buildTraceMatrix(defs, tags);
  const json = renderMatrixJson(matrix);
  const md = renderMatrixMd(matrix);
  const stderr: string[] = [];
  for (const id of unmappedP0) stderr.push(`TRACE_P0_UNMAPPED ${id}`);
  for (const t of unknownTags) stderr.push(`TRACE_UNKNOWN_REQ ${t.file}`);
  if (check && (checkStale(fs.readOptional(MATRIX_JSON), json) || checkStale(fs.readOptional(MATRIX_MD), md))) {
    stderr.push('TRACE_MATRIX_STALE');
  }
  return {
    exitCode: stderr.length > 0 ? 1 : 0,
    stdout: [`trace: ${String(matrix.requirements.length)} requirements, ${String(tags.length)} tags`],
    stderr,
    writes: check ? {} : { [MATRIX_JSON]: json, [MATRIX_MD]: md },
  };
}
