// GEN-STR guard for the Pydantic generation step (design DC-24, build failure
// table). pydantic-core rejects an unpaired surrogate with `string_unicode` in
// every `str` that carries a length or pattern constraint, and in a `Literal`,
// but accepts it in an unconstrained `str`. Every TS string primitive carries
// `maxLength` or `pattern`, so the generated models must contain no bare `str`;
// if one appears, generation fails instead of shipping a field that would accept
// what Zod rejects (20.12). Kept apart from generate.ts, which runs the
// pipeline on import, so it can be unit-tested without spawning uv.

import { GenerationError } from './json-schema.js';

const CLASS_LINE = /^class (\w+)\(/;
const TYPE_ALIAS_LINE = /^type (\w+)\b.*=/;
const FIELD_LINE = /^ {4}(\w+)\s*:/;
const STR_TOKEN = /\bstr\b/g;
const CONSTRAINT = /\b(max_length|pattern)=/;

/** Replaces string literals with `""` and drops a trailing comment. */
function stripLiterals(line: string): string {
  let out = '';
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line.charAt(i);
    if (quote !== null) {
      if (ch === '\\') i++;
      else if (ch === quote) {
        quote = null;
        out += '""';
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#') {
      break;
    } else {
      out += ch;
    }
  }
  return out;
}

function depthChange(text: string): number {
  let depth = 0;
  for (const ch of text) {
    if (ch === '[' || ch === '(') depth++;
    else if (ch === ']' || ch === ')') depth--;
  }
  return depth;
}

/** Text of the balanced parenthesized group that opens at `text[open]`. */
function group(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text.charAt(i);
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') {
      depth--;
      if (depth === 0) return text.slice(open, i + 1);
    }
  }
  return text.slice(open);
}

/** Tokens that may sit between `str` and its `Field(...)` inside `Annotated[...]`. */
const OPTIONAL_SENTINELS = ['|MISSING', '|None'] as const;

/** True when every `str` in a whitespace-free annotation is `Annotated[str, Field(<constraint>)]`. */
function allStrConstrained(annotation: string): boolean {
  for (const match of annotation.matchAll(STR_TOKEN)) {
    const at = match.index;
    const before = annotation.slice(0, at);
    let after = annotation.slice(at + match[0].length);
    if (!before.endsWith('Annotated[')) return false;
    // An optional constrained string renders as `Annotated[str | MISSING,
    // Field(...)]` (use-missing-sentinel) or `Annotated[str | None, Field(...)]`,
    // so the sentinel may sit between `str` and its `Field(...)`.
    for (const sentinel of OPTIONAL_SENTINELS) {
      if (after.startsWith(sentinel)) {
        after = after.slice(sentinel.length);
        break;
      }
    }
    if (!after.startsWith(',Field(')) return false;
    const field = group(after, ',Field'.length);
    if (!CONSTRAINT.test(field)) return false;
  }
  return true;
}

interface Statement {
  readonly owner: string;
  readonly text: string;
}

/** Field annotations (`<Model>.<field>`) and type alias values (`<Alias>.__value__`). */
function statements(models: string): Statement[] {
  const out: Statement[] = [];
  let model = '';
  let current: { owner: string; text: string; depth: number } | null = null;
  for (const raw of models.split('\n')) {
    const line = stripLiterals(raw);
    if (current !== null) {
      current.text += line;
      current.depth += depthChange(line);
      if (current.depth <= 0) {
        out.push({ owner: current.owner, text: current.text });
        current = null;
      }
      continue;
    }
    const cls = CLASS_LINE.exec(line);
    if (cls !== null) {
      model = cls[1] ?? '';
      continue;
    }
    const alias = TYPE_ALIAS_LINE.exec(line);
    const field = alias === null ? FIELD_LINE.exec(line) : null;
    let owner: string | null = null;
    let body = '';
    if (alias !== null) {
      owner = `${alias[1] ?? ''}.__value__`;
      body = line.slice(line.indexOf('=') + 1);
    } else if (field !== null && model !== '' && field[1] !== 'model_config') {
      owner = `${model}.${field[1] ?? ''}`;
      body = line.slice(line.indexOf(':') + 1);
    }
    if (owner === null) continue;
    const depth = depthChange(body);
    if (depth > 0) current = { owner, text: body, depth };
    else out.push({ owner, text: body });
  }
  return out;
}

/**
 * Throws `GEN-STR <model>.<field>: unconstrained str (Requirement 20.12)` for
 * each field or type alias of `models` whose annotation holds a `str` without
 * `max_length` or `pattern`, as a field, list item, tuple item, dict key or
 * union arm.
 *
 * @param models text of the generated `models.py`
 */
export function assertNoUnconstrainedStr(models: string): void {
  const lines = statements(models)
    .filter((s) => !allStrConstrained(s.text.replace(/\s+/g, '')))
    .map((s) => `GEN-STR ${s.owner}: unconstrained str (Requirement 20.12)`);
  if (lines.length > 0) throw new GenerationError('GEN-STR', lines);
}
