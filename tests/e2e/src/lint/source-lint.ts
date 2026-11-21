export type LintRule =
  | 'E2E_LINT_WAIT'
  | 'E2E_LINT_SKIP_REASON'
  | 'E2E_LINT_SEED'
  | 'E2E_LINT_DURATION'
  | 'E2E_LINT_TESTID'
  | 'E2E_LINT_SESSION_D'
  | 'E2E_LINT_POINTER';

export interface LintViolation {
  readonly rule: LintRule;
  readonly file: string;
  readonly line: number;
  readonly text: string;
}
export interface LintAllowances {
  /** `data-testid` values listed in config/selectors.md. */
  readonly testIds: ReadonlySet<string>;
}

/** The five bound helpers allowed to compare a harness duration to a bound (12.3). */
export const BOUND_HELPERS = ['waitForTerminal', 'waitForRevocation', 'waitForDisable', 'waitForDemandBuild', 'stepDeletion'] as const;

const isPointerFile = (file: string): boolean => /(^|\/)a11y\/keyboard-path\.spec\.ts$/.test(file) || /(^|\/)editor\/[^/]+\.spec\.ts$/.test(file);
const isSliceFile = (file: string): boolean => /(^|\/)slice\/mvp-exit\.spec\.ts$/.test(file);

/** Splits the top-level arguments of a call whose opening parenthesis is at `open`. */
function callArgs(text: string, open: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let cur = '';
  for (let i = open; i < text.length; i++) {
    const c = text[i] as string;
    if (quote !== null) {
      cur += c;
      if (c === '\\') cur += text[++i] ?? '';
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      quote = c;
      cur += c;
    } else if (c === '(' || c === '[' || c === '{') {
      if (depth > 0) cur += c;
      depth++;
    } else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) {
        if (cur.trim() !== '') args.push(cur.trim());
        return args;
      }
      cur += c;
    } else if (c === ',' && depth === 1) {
      args.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  return args;
}

const lineOf = (text: string, index: number): number => text.slice(0, index).split('\n').length;
const STRING_LITERAL = /^(['"`])(?!\1)[\s\S]*\1$/;

export function lintE2eSource(file: string, text: string, allow: LintAllowances): LintViolation[] {
  const out: LintViolation[] = [];
  const lines = text.split('\n');
  const add = (rule: LintRule, line: number): void => {
    out.push({ rule, file, line, text: (lines[line - 1] ?? '').trim() });
  };
  const code = (l: string): boolean => !/^\s*(\/\/|#|\*|\/\*)/.test(l);

  lines.forEach((l, i) => {
    if (!code(l)) return;
    const n = i + 1;
    if (/\bwaitForTimeout\s*\(/.test(l) || /\bsetTimeout\s*\(/.test(l)) add('E2E_LINT_WAIT', n);
    if (/seed/i.test(l) && /(Math\.random|crypto\.randomInt|Date\.now\s*\()/.test(l)) add('E2E_LINT_SEED', n);
    if (
      /expect\s*\(.*(duration|elapsed|latency|seconds|ms)\b.*\)\s*\.(toBeLessThan|toBeLessThanOrEqual|toBeGreaterThan|toBeGreaterThanOrEqual)/i.test(l) &&
      !BOUND_HELPERS.some((h) => l.includes(h))
    ) {
      add('E2E_LINT_DURATION', n);
    }
    for (const m of l.matchAll(/getByTestId\s*\(\s*['"`]([^'"`]+)['"`]/g)) {
      if (!allow.testIds.has(m[1] as string)) add('E2E_LINT_TESTID', n);
    }
    if (isPointerFile(file) && /(\.click\(|\.hover\(|\.dblclick\(|\.tap\(|\bmouse\.|\.dragTo\()/.test(l)) add('E2E_LINT_POINTER', n);
  });

  for (const m of text.matchAll(/\btest\.(?:skip|fixme)\s*\(/g)) {
    const open = (m.index) + m[0].length - 1;
    const args = callArgs(text, open);
    const reason = args[1];
    if (reason === undefined || !STRING_LITERAL.test(reason)) add('E2E_LINT_SKIP_REASON', lineOf(text, m.index));
  }

  if (isSliceFile(file)) {
    for (const m of text.matchAll(/sessions\.context\(\s*['"]User_D['"]/g)) {
      const before = text.slice(0, m.index);
      const steps = [...before.matchAll(/test\.step\(\s*['"`]([^'"`]*)['"`]/g)];
      const title = steps[steps.length - 1]?.[1] ?? '';
      if (!/\b(project|demand)\b/.test(title)) add('E2E_LINT_SESSION_D', lineOf(text, m.index));
    }
  }
  return out.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
}

export function parseSelectorAllowances(md: string): Set<string> {
  return new Set([...md.matchAll(/^\|\s*`([a-z0-9-]+)`\s*\|/gm)].map((m) => m[1] as string));
}

export const formatViolation = (v: LintViolation): string => `${v.rule} ${v.file}:${String(v.line)} ${v.text}`;
