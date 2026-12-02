// Python constants generation step (Requirements 20.1, 20.4, 20.6, 20.8; design
// "Python constants generation"). Pure: it turns the TS constant values into the
// contents of `_generated/constants.py` and never touches the file system.
// `tools/generate.ts` writes the returned files.
//
// Every value is emitted as a Python literal: arrays become `tuple`, plain
// objects become `MappingProxyType`, RegExps become their source string. Names
// and entries keep TS declaration order. Output is shaped the way
// `ruff format` (line length 100) prints it, so the formatting pass that
// `generate.ts` runs afterwards changes nothing: a collection stays on one line
// when that line fits, and otherwise is exploded one item per line with a
// trailing comma.
//
// Contract families add their constants to `PYTHON_CONSTANTS` as they land, in
// the order of the design list.

import { BOUNDS } from '../constants/bounds.js';
import {
  EVALUATION_FAILURE_CATEGORIES,
  EVALUATION_REQUEST_STATUSES,
  EVALUATION_SUGGESTED_ACTIONS,
  EXPECTED_DIRECTIONS,
  GOAL_METRIC,
  INSUFFICIENT_RUN_REASONS,
  PLANNING_FAILURE_CATEGORIES,
  PLANNING_REQUEST_STATUSES,
} from '../constants/ai-requests.js';
import {
  HELPER_DISCLOSURE,
  HELPER_ACTIVE_TOOLS,
  HELPER_UI_ACTION_TYPES,
  HELPER_AGENT_UI_ACTION_TYPES,
  HELPER_PROPOSAL_FAILURES,
  HELPER_DELEGATION_FAILURES,
  HELPER_DELEGATION_TARGETS,
  HELPER_COMPUTED_CHANGE_FIELDS,
  HELPER_CITATION_SOURCES,
  HELPER_CITATION_TYPES,
  HELPER_MEMORY_KINDS,
  HELPER_MEMORY_CLEAR_SCOPES,
  HELPER_PLAYBACK_MODES,
  HELPER_PLAYBACK_VIEWS,
  HELPER_PLAYBACK_LAYERS,
} from '../constants/helper-chat.js';
import {
  PRECOMPUTED,
  SIMULATED,
  SYNTHETIC_DEMAND,
  SYNTHETIC_DEMAND_LIMITATION,
} from '../constants/labels.js';
import { SERVICE_REGION_BBOX_WGS84 } from '../constants/service-region.js';
import {
  CATALOG_BASE_ROUTE_ID_PATTERN,
  CATALOG_ROUTE_ID_PATTERN,
  CATALOG_STOP_ID_PATTERN,
  TRANSIT_CATALOG_VERSION_PATTERN,
  TRANSIT_STOP_CATALOG_VERSION_PATTERN,
} from '../constants/transit-catalog.js';
import {
  RENDERED_VEHICLE_TYPES,
  VEHICLE_CLASSES,
  VTYPE_DEFAULTS,
} from '../demand/vehicle-class.js';
import {
  FIELD_CODE_RULES,
  FIELD_ERROR_MESSAGES,
  GENERIC_FIELD_MESSAGE,
  GENERIC_TOP_LEVEL_MESSAGE,
  TOP_LEVEL_MESSAGES,
} from '../errors/adapter.js';
import {
  ERROR_CODES,
  ERROR_CODE_TABLE,
  FIELD_ERROR_CODES,
  FIELD_ERROR_ENTRY_CODES,
  SCHEMA_ISSUE_CODES,
} from '../errors/codes.js';
import { D02_METRICS, METRIC_UNITS } from '../constants/metrics.js';
import {
  BETTER_DIRECTION,
  COMPARABILITY_FIELDS,
  COMPARISON_KINDS,
  COMPARISON_ALGORITHM_VERSION,
  DELTA_OUTCOMES,
  DELTA_PERCENT_REASONS,
  DEMAND_COMPARABILITY_FIELDS,
  DISCLOSURE_CODES,
  LIMITATION_CODES,
} from '../constants/comparison.js';
import {
  PLANNING_GOALS,
  PLANNING_LOCALES,
  PROPOSAL_DECISIONS,
  PROPOSAL_ORIGINS,
  RECOMMENDATION_TARGET_KINDS,
} from '../constants/planning.js';
import { CONNECTION_STATES } from '../network/network-geometry.js';
import { DEFAULT_SIGNAL_HEAD_LIMIT, SIGNAL_CHUNK_SECONDS } from '../constants/signals.js';
import {
  ASSUMPTIONS_VERSION_PATTERN,
  DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
  DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT,
  DEFAULT_DEMAND_SEED,
  DEMAND_ORIGINS,
  SYSTEM_ACTOR_ID,
} from '../constants/default-demand.js';
import { DEFAULT_DEMAND_STATUSES, GATEWAY_DIRECTIONS } from '../demand/default-demand.js';
import { PROJECT_DELETION_STATUSES } from '../project/project-deletion.js';
import {
  DEFAULT_RUN_DURATION_SECONDS,
  DEFAULT_RUN_SEED,
  DEFAULT_TRAJECTORY_SAMPLE_SECONDS,
  TRANSIT_BUS_LENGTH_METERS,
} from '../constants/run.js';
import {
  FAILURE_CATEGORIES,
  RUN_STATUSES,
  RUN_STATUS_RANK,
  RUN_TRANSITIONS,
} from '../run/lifecycle.js';
import { ID_PATTERNS } from '../primitives/ids.js';
import { CURRENT_SCHEMA_VERSION } from '../primitives/schema-version.js';
import { AUTHZ_REASON_ERROR_CODE } from '../access/authorize.js';
import { PERMISSION_KIND, PERMISSION_MATRIX, PERMISSIONS } from '../access/permissions.js';
import { ROLE_RANK, ROLES } from '../access/roles.js';
import { GenerationError, type GeneratedFile } from './json-schema.js';

export const PYTHON_GENERATED_DIR = 'python/src/simtj_contracts/_generated';
export const PYTHON_CONSTANTS_FILE = `${PYTHON_GENERATED_DIR}/constants.py`;
export const PYTHON_GENERATED_INIT_FILE = `${PYTHON_GENERATED_DIR}/__init__.py`;

/** ruff `line-length` from the root `pyproject.toml`. */
const LINE_LENGTH = 100;
const INDENT = '    ';
const UPPER_SNAKE = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/;

/**
 * One module-level name. `value` must be `null`, a boolean, a finite number, a
 * string, a flag-free RegExp, or an array or plain object of those; anything
 * else fails generation with `GEN-PYCONST`.
 */
export interface PythonConstant {
  readonly name: string;
  readonly value: unknown;
}

function entries(record: Readonly<Record<string, unknown>>): PythonConstant[] {
  return Object.entries(record).map(([name, value]) => ({ name, value }));
}

/**
 * Every constant of `_generated/constants.py`, in output order: the `BOUNDS`
 * entries as module-level names, then the design list. `FIELD_ERROR_ENTRY_CODES`,
 * the message templates and the two generic messages are additions to the
 * design list, so the Python adapter takes its templates from the TS source.
 */
export const PYTHON_CONSTANTS: readonly PythonConstant[] = Object.freeze([
  ...entries(BOUNDS),
  { name: 'ERROR_CODES', value: ERROR_CODES },
  { name: 'ERROR_CODE_TABLE', value: ERROR_CODE_TABLE },
  { name: 'FIELD_ERROR_CODES', value: FIELD_ERROR_CODES },
  { name: 'SCHEMA_ISSUE_CODES', value: SCHEMA_ISSUE_CODES },
  { name: 'FIELD_ERROR_ENTRY_CODES', value: FIELD_ERROR_ENTRY_CODES },
  { name: 'FIELD_CODE_RULES', value: FIELD_CODE_RULES },
  { name: 'FIELD_ERROR_MESSAGES', value: FIELD_ERROR_MESSAGES },
  { name: 'GENERIC_FIELD_MESSAGE', value: GENERIC_FIELD_MESSAGE },
  { name: 'TOP_LEVEL_MESSAGES', value: TOP_LEVEL_MESSAGES },
  { name: 'GENERIC_TOP_LEVEL_MESSAGE', value: GENERIC_TOP_LEVEL_MESSAGE },
  { name: 'ROLES', value: ROLES },
  { name: 'ROLE_RANK', value: ROLE_RANK },
  { name: 'PERMISSIONS', value: PERMISSIONS },
  { name: 'PERMISSION_KIND', value: PERMISSION_KIND },
  { name: 'PERMISSION_MATRIX', value: PERMISSION_MATRIX },
  { name: 'AUTHZ_REASON_ERROR_CODE', value: AUTHZ_REASON_ERROR_CODE },
  { name: 'D02_METRICS', value: D02_METRICS },
  { name: 'METRIC_UNITS', value: METRIC_UNITS },
  { name: 'COMPARABILITY_FIELDS', value: COMPARABILITY_FIELDS },
  { name: 'COMPARISON_KINDS', value: COMPARISON_KINDS },
  { name: 'BETTER_DIRECTION', value: BETTER_DIRECTION },
  { name: 'DELTA_OUTCOMES', value: DELTA_OUTCOMES },
  { name: 'DISCLOSURE_CODES', value: DISCLOSURE_CODES },
  { name: 'LIMITATION_CODES', value: LIMITATION_CODES },
  { name: 'COMPARISON_ALGORITHM_VERSION', value: COMPARISON_ALGORITHM_VERSION },
  { name: 'DEMAND_COMPARABILITY_FIELDS', value: DEMAND_COMPARABILITY_FIELDS },
  { name: 'DELTA_PERCENT_REASONS', value: DELTA_PERCENT_REASONS },
  { name: 'PLANNING_GOALS', value: PLANNING_GOALS },
  { name: 'GOAL_METRIC', value: GOAL_METRIC },
  { name: 'PLANNING_FAILURE_CATEGORIES', value: PLANNING_FAILURE_CATEGORIES },
  { name: 'EVALUATION_FAILURE_CATEGORIES', value: EVALUATION_FAILURE_CATEGORIES },
  { name: 'EVALUATION_REQUEST_STATUSES', value: EVALUATION_REQUEST_STATUSES },
  { name: 'PLANNING_REQUEST_STATUSES', value: PLANNING_REQUEST_STATUSES },
  { name: 'INSUFFICIENT_RUN_REASONS', value: INSUFFICIENT_RUN_REASONS },
  { name: 'EVALUATION_SUGGESTED_ACTIONS', value: EVALUATION_SUGGESTED_ACTIONS },
  { name: 'EXPECTED_DIRECTIONS', value: EXPECTED_DIRECTIONS },
  { name: 'HELPER_DISCLOSURE', value: HELPER_DISCLOSURE },
  { name: 'HELPER_ACTIVE_TOOLS', value: HELPER_ACTIVE_TOOLS },
  { name: 'HELPER_UI_ACTION_TYPES', value: HELPER_UI_ACTION_TYPES },
  { name: 'HELPER_AGENT_UI_ACTION_TYPES', value: HELPER_AGENT_UI_ACTION_TYPES },
  { name: 'HELPER_PROPOSAL_FAILURES', value: HELPER_PROPOSAL_FAILURES },
  { name: 'HELPER_DELEGATION_FAILURES', value: HELPER_DELEGATION_FAILURES },
  { name: 'HELPER_DELEGATION_TARGETS', value: HELPER_DELEGATION_TARGETS },
  { name: 'HELPER_COMPUTED_CHANGE_FIELDS', value: HELPER_COMPUTED_CHANGE_FIELDS },
  { name: 'HELPER_CITATION_SOURCES', value: HELPER_CITATION_SOURCES },
  { name: 'HELPER_CITATION_TYPES', value: HELPER_CITATION_TYPES },
  { name: 'HELPER_MEMORY_KINDS', value: HELPER_MEMORY_KINDS },
  { name: 'HELPER_MEMORY_CLEAR_SCOPES', value: HELPER_MEMORY_CLEAR_SCOPES },
  { name: 'HELPER_PLAYBACK_MODES', value: HELPER_PLAYBACK_MODES },
  { name: 'HELPER_PLAYBACK_VIEWS', value: HELPER_PLAYBACK_VIEWS },
  { name: 'HELPER_PLAYBACK_LAYERS', value: HELPER_PLAYBACK_LAYERS },
  { name: 'PLANNING_LOCALES', value: PLANNING_LOCALES },
  { name: 'PROPOSAL_ORIGINS', value: PROPOSAL_ORIGINS },
  { name: 'PROPOSAL_DECISIONS', value: PROPOSAL_DECISIONS },
  { name: 'RECOMMENDATION_TARGET_KINDS', value: RECOMMENDATION_TARGET_KINDS },
  { name: 'PROJECT_DELETION_STATUSES', value: PROJECT_DELETION_STATUSES },
  { name: 'RUN_STATUSES', value: RUN_STATUSES },
  { name: 'RUN_TRANSITIONS', value: RUN_TRANSITIONS },
  { name: 'RUN_STATUS_RANK', value: RUN_STATUS_RANK },
  { name: 'FAILURE_CATEGORIES', value: FAILURE_CATEGORIES },
  { name: 'DEFAULT_RUN_SEED', value: DEFAULT_RUN_SEED },
  { name: 'DEFAULT_RUN_DURATION_SECONDS', value: DEFAULT_RUN_DURATION_SECONDS },
  { name: 'DEFAULT_TRAJECTORY_SAMPLE_SECONDS', value: DEFAULT_TRAJECTORY_SAMPLE_SECONDS },
  { name: 'TRANSIT_BUS_LENGTH_METERS', value: TRANSIT_BUS_LENGTH_METERS },
  { name: 'SIGNAL_CHUNK_SECONDS', value: SIGNAL_CHUNK_SECONDS },
  { name: 'CONNECTION_STATES', value: CONNECTION_STATES },
  { name: 'DEFAULT_SIGNAL_HEAD_LIMIT', value: DEFAULT_SIGNAL_HEAD_LIMIT },
  { name: 'DEFAULT_DEMAND_ASSUMPTIONS_VERSION', value: DEFAULT_DEMAND_ASSUMPTIONS_VERSION },
  {
    name: 'DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT',
    value: DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT,
  },
  { name: 'DEFAULT_DEMAND_SEED', value: DEFAULT_DEMAND_SEED },
  { name: 'ASSUMPTIONS_VERSION_PATTERN', value: ASSUMPTIONS_VERSION_PATTERN },
  { name: 'DEMAND_ORIGINS', value: DEMAND_ORIGINS },
  { name: 'SYSTEM_ACTOR_ID', value: SYSTEM_ACTOR_ID },
  { name: 'DEFAULT_DEMAND_STATUSES', value: DEFAULT_DEMAND_STATUSES },
  { name: 'GATEWAY_DIRECTIONS', value: GATEWAY_DIRECTIONS },
  { name: 'VEHICLE_CLASSES', value: VEHICLE_CLASSES },
  { name: 'VTYPE_DEFAULTS', value: VTYPE_DEFAULTS },
  { name: 'RENDERED_VEHICLE_TYPES', value: RENDERED_VEHICLE_TYPES },
  { name: 'SYNTHETIC_DEMAND', value: SYNTHETIC_DEMAND },
  { name: 'SIMULATED', value: SIMULATED },
  { name: 'PRECOMPUTED', value: PRECOMPUTED },
  { name: 'SYNTHETIC_DEMAND_LIMITATION', value: SYNTHETIC_DEMAND_LIMITATION },
  { name: 'SERVICE_REGION_BBOX_WGS84', value: SERVICE_REGION_BBOX_WGS84 },
  { name: 'TRANSIT_CATALOG_VERSION_PATTERN', value: TRANSIT_CATALOG_VERSION_PATTERN },
  { name: 'TRANSIT_STOP_CATALOG_VERSION_PATTERN', value: TRANSIT_STOP_CATALOG_VERSION_PATTERN },
  { name: 'CATALOG_ROUTE_ID_PATTERN', value: CATALOG_ROUTE_ID_PATTERN },
  { name: 'CATALOG_STOP_ID_PATTERN', value: CATALOG_STOP_ID_PATTERN },
  { name: 'CATALOG_BASE_ROUTE_ID_PATTERN', value: CATALOG_BASE_ROUTE_ID_PATTERN },
  { name: 'CURRENT_SCHEMA_VERSION', value: CURRENT_SCHEMA_VERSION },
  { name: 'ID_PATTERNS', value: ID_PATTERNS },
]);

/** `GEN-PYCONST <where>: <reason>` for a constant the generator cannot write. */
function fail(where: string, reason: string): never {
  throw new GenerationError('GEN-PYCONST', [`GEN-PYCONST ${where}: ${reason}`]);
}

/** A plain object (prototype `Object.prototype` or `null`). */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function numberLiteral(value: number, where: string): string {
  if (!Number.isFinite(value)) {
    fail(where, 'non-finite number');
  }
  if (Number.isInteger(value) && Math.abs(value) > Number.MAX_SAFE_INTEGER) {
    fail(where, 'integer above 2^53 - 1');
  }
  // Integers print without exponent below 1e21; other values print as the
  // shortest round-trip form, which is also a valid Python float literal.
  return String(value);
}

/** A double-quoted Python string literal (JSON escapes are valid Python escapes). */
function stringLiteral(value: string): string {
  return JSON.stringify(value);
}

/** The value as Python source, flat on one line. */
function flat(value: unknown, where: string): string {
  if (value === null) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value === 'number') return numberLiteral(value, where);
  if (typeof value === 'string') return stringLiteral(value);
  if (value instanceof RegExp) {
    if (value.flags !== '') fail(where, 'regex flags');
    return stringLiteral(value.source);
  }
  if (Array.isArray(value)) {
    const items = (value as readonly unknown[]).map((v, i) => flat(v, `${where}[${String(i)}]`));
    if (items.length === 1) return `(${items[0] ?? ''},)`;
    return `(${items.join(', ')})`;
  }
  if (isRecord(value)) {
    const items = Object.entries(value).map(
      ([k, v]) => `${stringLiteral(k)}: ${flat(v, `${where}.${k}`)}`,
    );
    return `MappingProxyType({${items.join(', ')}})`;
  }
  fail(where, 'unsupported value');
}

/**
 * The value as Python source lines. `indent` is the indentation of the line the
 * value starts on, `prefix` the text before it on that line and `suffix` the
 * text after it. The first line excludes indent and prefix; the last line
 * excludes the suffix.
 */
function render(
  value: unknown,
  indent: string,
  prefix: string,
  suffix: string,
  where: string,
): string[] {
  const oneLine = flat(value, where);
  const fits = indent.length + prefix.length + oneLine.length + suffix.length <= LINE_LENGTH;
  const collection = Array.isArray(value) || isRecord(value);
  if (fits || !collection) return [oneLine];
  // A one-element tuple's comma is syntax, not a magic trailing comma, so ruff
  // would print it flat; it is exploded like any other tuple only when it does
  // not fit, which is also what ruff does.
  const inner = indent + INDENT;
  if (Array.isArray(value)) {
    const lines = ['('];
    (value as readonly unknown[]).forEach((item, i) => {
      lines.push(...itemLines(item, inner, '', ',', `${where}[${String(i)}]`));
    });
    lines.push(`${indent})`);
    return lines;
  }
  const dictIndent = inner + INDENT;
  const lines = ['MappingProxyType(', `${inner}{`];
  for (const [k, v] of Object.entries(value)) {
    lines.push(...itemLines(v, dictIndent, `${stringLiteral(k)}: `, ',', `${where}.${k}`));
  }
  lines.push(`${inner}}`, `${indent})`);
  return lines;
}

/** Full lines (indent, prefix and suffix included) for one collection item. */
function itemLines(
  value: unknown,
  indent: string,
  prefix: string,
  suffix: string,
  where: string,
): string[] {
  const lines = render(value, indent, prefix, suffix, where);
  const last = lines.length - 1;
  return lines.map((line, i) => {
    const head = i === 0 ? `${indent}${prefix}${line}` : line;
    return i === last ? `${head}${suffix}` : head;
  });
}

function usesMappingProxy(value: unknown): boolean {
  if (Array.isArray(value)) return (value as readonly unknown[]).some(usesMappingProxy);
  return isRecord(value);
}

const MODULE_DOCSTRING = [
  '"""Contract_Constants for Python, generated from the TypeScript sources of @simtj/contracts.',
  '',
  'Generated by ``src/tools/python-constants.ts``. Do not edit: run',
  '``pnpm --filter @simtj/contracts build``. Arrays are tuples and objects are',
  '``MappingProxyType``, so no importer can change a value. Python modules import these',
  'names and never redefine them.',
  '"""',
];

const INIT_DOCSTRING =
  '"""Generated modules of simtj_contracts. Do not edit; run ``pnpm --filter @simtj/contracts build``."""\n';

/** Generates `_generated/__init__.py` and `_generated/constants.py`. */
export function generatePythonConstants(
  constants: readonly PythonConstant[] = PYTHON_CONSTANTS,
): GeneratedFile[] {
  const seen = new Set<string>();
  const body: string[] = [];
  for (const { name, value } of constants) {
    if (!UPPER_SNAKE.test(name)) {
      fail(name, 'name is not UPPER_SNAKE_CASE');
    }
    if (seen.has(name)) fail(name, 'duplicate name');
    seen.add(name);
    body.push(...itemLines(value, '', `${name} = `, '', name));
  }
  const header = [...MODULE_DOCSTRING, ''];
  if (constants.some((c) => usesMappingProxy(c.value))) {
    header.push('from types import MappingProxyType', '');
  }
  const content = `${[...header, ...body].join('\n')}\n`;
  return [
    { path: PYTHON_GENERATED_INIT_FILE, content: INIT_DOCSTRING },
    { path: PYTHON_CONSTANTS_FILE, content },
  ];
}
