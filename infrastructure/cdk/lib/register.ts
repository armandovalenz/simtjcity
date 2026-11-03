// `lib/register.ts` — the Request_Register parser, renderer and link checker
// (design "Request_Register", Requirements 19.1 and 19.5).
//
// The Request_Register is the single Markdown table in
// `infrastructure/cdk/REQUESTS.md`. Every infrastructure change requested by
// another spec gets one row; every `PERMISSIONS` entry and every
// `ComponentFunction` carries a `requestId` that must link to a row here
// (except the platform sentinel `PLATFORM`, which is always considered linked).
//
// `parseRegister` reads the table into typed rows and rejects any structural
// defect by throwing `RegisterFormatError(line, reason)`. `renderRegister`
// writes rows back to the table and refuses cells that contain `|` or a
// newline, because the table carries no escaping and must stay readable as
// plain Markdown. `checkRegisterLinks` reports which referenced IDs have no
// row.

/** The five allowed `status` values, in no particular order. */
export const REGISTER_STATUSES = [
  'REQUESTED',
  'ACCEPTED',
  'BLOCKED',
  'IMPLEMENTED',
  'REJECTED',
] as const;

/** One of the five allowed Request_Register `status` values. */
export type RegisterStatus = (typeof REGISTER_STATUSES)[number];

/** The six Request_Register columns, in table order. */
export const REGISTER_COLUMNS = [
  'requestId',
  'requestingSpec',
  'resources',
  'permissions',
  'status',
  'pr',
] as const;

/** The number of Request_Register columns (6). */
const COLUMN_COUNT = REGISTER_COLUMNS.length;

/** One typed Request_Register row (design "Request_Register row"). */
export interface RegisterRow {
  /** `IR-NNN`, unique and gap-free across the table. */
  readonly requestId: `IR-${string}`;
  /** The spec that requested the change. */
  readonly requestingSpec: string;
  /** Resources named, or the reason for a `BLOCKED`/`REJECTED` row. */
  readonly resources: string;
  /** Permissions requested. */
  readonly permissions: string;
  /** One of the five allowed statuses. */
  readonly status: RegisterStatus;
  /** `—` (none) or `#<number>`. */
  readonly pr: '—' | `#${number}`;
}

/**
 * Thrown by `parseRegister` and `renderRegister` on any structural defect.
 * `line` is the 1-based source line for a parse error, or `0` for a render
 * error that is not tied to a source line.
 */
export class RegisterFormatError extends Error {
  readonly line: number;
  readonly reason: string;

  constructor(line: number, reason: string) {
    super(`Request_Register format error at line ${String(line)}: ${reason}`);
    this.name = 'RegisterFormatError';
    this.line = line;
    this.reason = reason;
  }
}

/** The platform sentinel that `checkRegisterLinks` always treats as linked. */
export const PLATFORM = 'PLATFORM' as const;

/** `IR-NNN`: `IR-` followed by exactly three digits. */
const REQUEST_ID_PATTERN = /^IR-\d{3}$/;

/** `pr` cell: `#` followed by one or more digits. The em dash `—` is handled separately. */
const PR_PATTERN = /^#\d+$/;

const STATUS_SET: ReadonlySet<string> = new Set<string>(REGISTER_STATUSES);

/** Zero-pad a request number to the `IR-NNN` form. */
function formatRequestId(n: number): string {
  return `IR-${String(n).padStart(3, '0')}`;
}

/** The numeric part of an `IR-NNN` id. Assumes the id already matched the pattern. */
function requestIdNumber(requestId: string): number {
  return Number.parseInt(requestId.slice(3), 10);
}

/**
 * Split one Markdown table row into its cells. A table row is `| a | b | ... |`:
 * it starts and ends with a pipe, and the cells are the pipe-separated parts
 * between them. Returns the trimmed cells, or `undefined` when the line is not
 * a pipe-delimited row.
 */
function splitRow(line: string): string[] | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return undefined;
  // Drop the leading and trailing pipe, then split on the interior pipes.
  const inner = trimmed.slice(1, -1);
  return inner.split('|').map((cell) => cell.trim());
}

/** True when the cells form a header separator row (`---`, `:--`, etc.). */
function isSeparatorRow(cells: readonly string[]): boolean {
  return cells.every((cell) => /^:?-+:?$/.test(cell));
}

/** A parsed table row and the 1-based source line it came from. */
interface LineCells {
  readonly lineNo: number;
  readonly cells: readonly string[];
}

/**
 * Validate one body row and append it to `rows`. Throws
 * `RegisterFormatError(lineNo, reason)` on any defect. `rows.length` is the
 * count of rows accepted so far, which fixes the expected next `IR-NNN` number.
 */
function appendBodyRow(rows: RegisterRow[], seenIds: Set<string>, entry: LineCells): void {
  const { lineNo, cells } = entry;

  if (isSeparatorRow(cells)) {
    throw new RegisterFormatError(lineNo, 'unexpected separator row in table body');
  }
  if (cells.length !== COLUMN_COUNT) {
    throw new RegisterFormatError(
      lineNo,
      `row must have ${String(COLUMN_COUNT)} columns, found ${String(cells.length)}`,
    );
  }

  const [requestId, requestingSpec, resources, permissions, status, pr] = cells as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];

  if (!REQUEST_ID_PATTERN.test(requestId)) {
    throw new RegisterFormatError(lineNo, `requestId must match IR-NNN, found "${requestId}"`);
  }
  if (seenIds.has(requestId)) {
    throw new RegisterFormatError(lineNo, `duplicate requestId "${requestId}"`);
  }
  const expectedNumber = rows.length + 1;
  if (requestIdNumber(requestId) !== expectedNumber) {
    throw new RegisterFormatError(
      lineNo,
      `requestId sequence has a gap: expected ${formatRequestId(expectedNumber)}, found "${requestId}"`,
    );
  }
  if (!STATUS_SET.has(status)) {
    throw new RegisterFormatError(lineNo, `unknown status "${status}"`);
  }
  if (pr !== '—' && !PR_PATTERN.test(pr)) {
    throw new RegisterFormatError(lineNo, `pr must be "—" or "#<number>", found "${pr}"`);
  }

  seenIds.add(requestId);
  rows.push({
    requestId: requestId as `IR-${string}`,
    requestingSpec,
    resources,
    permissions,
    status: status as RegisterStatus,
    pr: pr as '—' | `#${number}`,
  });
}

/**
 * Parse the Request_Register Markdown into typed rows.
 *
 * The table is the first Markdown table in the input: a header row naming the
 * six `REGISTER_COLUMNS` in order, a separator row, then one row per request.
 * Non-table lines before the header (prose, headings, blank lines) are skipped.
 * Parsing stops at the first blank or non-table line after the body.
 *
 * Throws `RegisterFormatError(line, reason)` on: a missing header, a wrong
 * header, a missing separator, a row with the wrong column count, a malformed
 * `requestId`, a duplicate id, a gap in the `IR-NNN` sequence (the body must be
 * `IR-001`, `IR-002`, … in order with no gaps), an unknown `status`, or a
 * malformed `pr`.
 */
export function parseRegister(markdown: string): RegisterRow[] {
  const lines = markdown.split('\n');

  // Find the header row: the first pipe-delimited row that is not a separator.
  let headerIndex = -1;
  let headerCells: readonly string[] | undefined;
  for (const [i, line] of lines.entries()) {
    const cells = splitRow(line);
    if (cells === undefined) continue;
    if (isSeparatorRow(cells)) continue;
    headerIndex = i;
    headerCells = cells;
    break;
  }
  if (headerCells === undefined) {
    throw new RegisterFormatError(1, 'no Markdown table header found');
  }

  if (
    headerCells.length !== COLUMN_COUNT ||
    !REGISTER_COLUMNS.every((col, i) => headerCells[i] === col)
  ) {
    throw new RegisterFormatError(
      headerIndex + 1,
      `header must be exactly: ${REGISTER_COLUMNS.join(', ')}`,
    );
  }

  // The line after the header must be the separator row.
  const separatorIndex = headerIndex + 1;
  const separatorLine = lines[separatorIndex];
  const separatorCells = separatorLine === undefined ? undefined : splitRow(separatorLine);
  if (separatorCells === undefined || !isSeparatorRow(separatorCells)) {
    throw new RegisterFormatError(separatorIndex + 1, 'header must be followed by a separator row');
  }
  if (separatorCells.length !== COLUMN_COUNT) {
    throw new RegisterFormatError(
      separatorIndex + 1,
      `separator must have ${String(COLUMN_COUNT)} columns`,
    );
  }

  const rows: RegisterRow[] = [];
  const seenIds = new Set<string>();

  for (const [i, line] of lines.entries()) {
    if (i <= separatorIndex) continue;
    const cells = splitRow(line);
    // Stop at the first line that is not a table row (blank line or prose).
    if (cells === undefined) break;
    appendBodyRow(rows, seenIds, { lineNo: i + 1, cells });
  }

  return rows;
}

/**
 * Validate one cell before rendering. A cell may not contain `|` or a newline:
 * the table carries no escaping, so such a cell would corrupt the Markdown.
 * Throws `RegisterFormatError(0, reason)` because a render error is not tied to
 * a source line.
 */
function assertRenderableCell(column: string, value: string): void {
  if (value.includes('|')) {
    throw new RegisterFormatError(0, `cell "${column}" contains "|": ${JSON.stringify(value)}`);
  }
  if (value.includes('\n') || value.includes('\r')) {
    throw new RegisterFormatError(
      0,
      `cell "${column}" contains a newline: ${JSON.stringify(value)}`,
    );
  }
}

/**
 * Render typed rows back to the Request_Register Markdown table.
 *
 * Emits the header row, the separator row, then one row per entry, columns
 * separated by ` | `. Rejects any cell containing `|` or a newline by throwing
 * `RegisterFormatError` instead of escaping, so the file stays plain Markdown.
 * The output round-trips through `parseRegister` for any rows that are
 * themselves valid (unique, gap-free `IR-NNN`). The trailing newline makes the
 * output a complete file body.
 */
export function renderRegister(rows: readonly RegisterRow[]): string {
  const lines: string[] = [];
  lines.push(`| ${REGISTER_COLUMNS.join(' | ')} |`);
  lines.push(`|${REGISTER_COLUMNS.map(() => '---').join('|')}|`);

  for (const row of rows) {
    const cells: ReadonlyArray<readonly [string, string]> = [
      ['requestId', row.requestId],
      ['requestingSpec', row.requestingSpec],
      ['resources', row.resources],
      ['permissions', row.permissions],
      ['status', row.status],
      ['pr', row.pr],
    ];
    for (const [column, value] of cells) {
      assertRenderableCell(column, value);
    }
    lines.push(`| ${cells.map(([, value]) => value).join(' | ')} |`);
  }

  return lines.join('\n') + '\n';
}

/**
 * Report which referenced `requestId`s have no Request_Register row.
 *
 * Returns the referenced IDs that are neither `PLATFORM` nor the id of a row in
 * `rows`, de-duplicated and sorted. An empty result means every reference is
 * linked. `PLATFORM` is always treated as linked, so it never appears in the
 * result.
 */
export function checkRegisterLinks(rows: readonly RegisterRow[], ids: readonly string[]): string[] {
  const known = new Set<string>(rows.map((row) => row.requestId));
  const missing = new Set<string>();
  for (const id of ids) {
    if (id === PLATFORM) continue;
    if (known.has(id)) continue;
    missing.add(id);
  }
  return [...missing].sort();
}
