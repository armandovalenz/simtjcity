// Constants parity (task 16.4; Requirements 5.1, 12.9, 18.2, 20.4, 23.7, 24.48).
//
// `tools/dump_constants.py` imports `simtj_contracts` and writes
// `fixtures/parity/py/constants.json` from the Python values, which are themselves
// generated from these TypeScript sources into `_generated/constants.py`. This test
// closes the loop from the other side: it reads that committed file and asserts every
// TypeScript constant export the task names equals the Python-dumped value, with
// identical names, members, order and values. `check:generated` proves the file is
// current, so a drift in either direction fails CI.
//
// The comparison is structural (JSON `===` deep equality). Arrays keep their element
// order, so `COMPARABILITY_FIELDS`, `RENDERED_VEHICLE_TYPES`, `ROLES`, `PERMISSIONS`,
// `VEHICLE_CLASSES`, `ERROR_CODES` and the `ERROR_CODE_TABLE` / `FIELD_ERROR_CODES`
// / matrix key sets are all order-checked, not just membership-checked.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { BOUNDS } from './constants/bounds.js';
import {
  EVALUATION_FAILURE_CATEGORIES,
  EVALUATION_REQUEST_STATUSES,
  EVALUATION_SUGGESTED_ACTIONS,
  EXPECTED_DIRECTIONS,
  GOAL_METRIC,
  INSUFFICIENT_RUN_REASONS,
  PLANNING_FAILURE_CATEGORIES,
  PLANNING_REQUEST_STATUSES,
} from './constants/ai-requests.js';
import {
  HELPER_DISCLOSURE,
  HELPER_ACTIVE_TOOLS,
  HELPER_UI_ACTION_TYPES,
  HELPER_CITATION_SOURCES,
  HELPER_CITATION_TYPES,
  HELPER_MEMORY_KINDS,
  HELPER_MEMORY_CLEAR_SCOPES,
  HELPER_PLAYBACK_MODES,
  HELPER_PLAYBACK_VIEWS,
  HELPER_PLAYBACK_LAYERS,
} from './constants/helper-chat.js';
import {
  COMPARABILITY_FIELDS,
  COMPARISON_ALGORITHM_VERSION,
  DELTA_PERCENT_REASONS,
  DEMAND_COMPARABILITY_FIELDS,
  LIMITATION_CODES,
} from './constants/comparison.js';
import { PROJECT_ITEMS_PK_ATTRIBUTE } from './storage/keys.js';
import { PRECOMPUTED, SYNTHETIC_DEMAND } from './constants/labels.js';
import { ROLES, ROLE_RANK } from './access/roles.js';
import { PERMISSIONS, PERMISSION_KIND, PERMISSION_MATRIX } from './access/permissions.js';
import { ERROR_CODES, ERROR_CODE_TABLE, FIELD_ERROR_CODES } from './errors/codes.js';
import { CURRENT_SCHEMA_VERSION } from './primitives/schema-version.js';
import { RENDERED_VEHICLE_TYPES, VEHICLE_CLASSES, VTYPE_DEFAULTS } from './demand/vehicle-class.js';

// The Python-dumped constants. Reading from the committed file (not spawning Python)
// keeps the test single-shot; `check:generated` guarantees the file is up to date.
const PY_CONSTANTS = JSON.parse(
  readFileSync(new URL('../fixtures/parity/py/constants.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

/**
 * A JSON-comparable copy of a TS constant: `readonly` tuples and frozen records
 * survive `JSON.parse(JSON.stringify())` unchanged, which is exactly how the Python
 * side serialized its tuples and `MappingProxyType` values. Comparing the round-tripped
 * value makes the assertion a byte-for-byte structural match of the two JSON shapes.
 */
function asJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value)) as unknown;
}

describe('Feature: data-contracts, constants parity (TS equals the Python dump)', () => {
  it('the committed constants.json is a non-empty object', () => {
    expect(typeof PY_CONSTANTS).toBe('object');
    expect(PY_CONSTANTS).not.toBeNull();
    expect(Object.keys(PY_CONSTANTS).length).toBeGreaterThan(0);
  });

  // --- Contract_Constants (the BOUNDS scalars) --------------------------------------
  //
  // Every bound is a named number in `constants/bounds.ts`. The Python dump emits each
  // one as a module-level scalar, so the JSON must carry an identical value under the
  // same `UPPER_SNAKE` name. The dump also carries scalars that are not bounds (e.g.
  // tolerances); those are out of this task's named set and are not asserted here.
  describe('Contract_Constants (BOUNDS)', () => {
    it.each(Object.entries(BOUNDS))('%s equals the Python-dumped value', (name, value) => {
      expect(PY_CONSTANTS, `${name} missing from constants.json`).toHaveProperty(name);
      expect(PY_CONSTANTS[name], name).toBe(value);
    });

    it('every bound name appears in the dump', () => {
      const missing = Object.keys(BOUNDS).filter((name) => !(name in PY_CONSTANTS));
      expect(missing).toEqual([]);
    });
  });

  // --- Structured constants ----------------------------------------------------------
  //
  // Each entry is the named export the task lists, compared by deep structural equality
  // against the dump. Object key order is not significant in JSON, but array element
  // order is, so enum ordering (ROLES, PERMISSIONS, VEHICLE_CLASSES, ERROR_CODES,
  // RENDERED_VEHICLE_TYPES, COMPARABILITY_FIELDS) is enforced by `toEqual` on arrays.
  const structured: ReadonlyArray<readonly [string, unknown]> = [
    ['COMPARABILITY_FIELDS', COMPARABILITY_FIELDS],
    ['DEMAND_COMPARABILITY_FIELDS', DEMAND_COMPARABILITY_FIELDS],
    ['LIMITATION_CODES', LIMITATION_CODES],
    ['COMPARISON_ALGORITHM_VERSION', COMPARISON_ALGORITHM_VERSION],
    ['DELTA_PERCENT_REASONS', DELTA_PERCENT_REASONS],
    ['PROJECT_ITEMS_PK_ATTRIBUTE', PROJECT_ITEMS_PK_ATTRIBUTE],
    ['CURRENT_SCHEMA_VERSION', CURRENT_SCHEMA_VERSION],
    ['RENDERED_VEHICLE_TYPES', RENDERED_VEHICLE_TYPES],
    ['ROLES', ROLES],
    ['ROLE_RANK', ROLE_RANK],
    ['PERMISSIONS', PERMISSIONS],
    ['PERMISSION_KIND', PERMISSION_KIND],
    ['PERMISSION_MATRIX', PERMISSION_MATRIX],
    ['VEHICLE_CLASSES', VEHICLE_CLASSES],
    ['VTYPE_DEFAULTS', VTYPE_DEFAULTS],
    ['SYNTHETIC_DEMAND', SYNTHETIC_DEMAND],
    ['PRECOMPUTED', PRECOMPUTED],
    ['GOAL_METRIC', GOAL_METRIC],
    ['PLANNING_FAILURE_CATEGORIES', PLANNING_FAILURE_CATEGORIES],
    ['EVALUATION_FAILURE_CATEGORIES', EVALUATION_FAILURE_CATEGORIES],
    ['EVALUATION_REQUEST_STATUSES', EVALUATION_REQUEST_STATUSES],
    ['PLANNING_REQUEST_STATUSES', PLANNING_REQUEST_STATUSES],
    ['INSUFFICIENT_RUN_REASONS', INSUFFICIENT_RUN_REASONS],
    ['EVALUATION_SUGGESTED_ACTIONS', EVALUATION_SUGGESTED_ACTIONS],
    ['EXPECTED_DIRECTIONS', EXPECTED_DIRECTIONS],
    ['HELPER_DISCLOSURE', HELPER_DISCLOSURE],
    ['HELPER_ACTIVE_TOOLS', HELPER_ACTIVE_TOOLS],
    ['HELPER_UI_ACTION_TYPES', HELPER_UI_ACTION_TYPES],
    ['HELPER_CITATION_SOURCES', HELPER_CITATION_SOURCES],
    ['HELPER_CITATION_TYPES', HELPER_CITATION_TYPES],
    ['HELPER_MEMORY_KINDS', HELPER_MEMORY_KINDS],
    ['HELPER_MEMORY_CLEAR_SCOPES', HELPER_MEMORY_CLEAR_SCOPES],
    ['HELPER_PLAYBACK_MODES', HELPER_PLAYBACK_MODES],
    ['HELPER_PLAYBACK_VIEWS', HELPER_PLAYBACK_VIEWS],
    ['HELPER_PLAYBACK_LAYERS', HELPER_PLAYBACK_LAYERS],
    ['FIELD_ERROR_CODES', FIELD_ERROR_CODES],
    ['ERROR_CODES', ERROR_CODES],
    ['ERROR_CODE_TABLE', ERROR_CODE_TABLE],
  ];

  describe('structured constants', () => {
    it.each(structured)('%s equals the Python-dumped value', (name, value) => {
      expect(PY_CONSTANTS, `${name} missing from constants.json`).toHaveProperty(name);
      expect(PY_CONSTANTS[name], name).toEqual(asJson(value));
    });
  });

  // --- Members and order, called out explicitly for the enum-like constants ----------
  //
  // `toEqual` above already checks these, but failing here points straight at a
  // reordered or missing member rather than at a large structural diff.
  describe('enum members and order', () => {
    it('ERROR_CODES has the same members in the same order', () => {
      expect(PY_CONSTANTS.ERROR_CODES).toEqual([...ERROR_CODES]);
    });

    it('ERROR_CODE_TABLE covers exactly ERROR_CODES as keys', () => {
      const table = PY_CONSTANTS.ERROR_CODE_TABLE as Record<string, unknown>;
      expect(new Set(Object.keys(table))).toEqual(new Set(ERROR_CODES));
    });

    it('every ERROR_CODE_TABLE row matches http and retryable', () => {
      const table = PY_CONSTANTS.ERROR_CODE_TABLE as Record<
        string,
        { http: number; retryable: boolean } | undefined
      >;
      for (const code of ERROR_CODES) {
        expect(table[code], code).toEqual({
          http: ERROR_CODE_TABLE[code].http,
          retryable: ERROR_CODE_TABLE[code].retryable,
        });
      }
    });

    it('ROLES, PERMISSIONS and VEHICLE_CLASSES keep their order', () => {
      expect(PY_CONSTANTS.ROLES).toEqual([...ROLES]);
      expect(PY_CONSTANTS.PERMISSIONS).toEqual([...PERMISSIONS]);
      expect(PY_CONSTANTS.VEHICLE_CLASSES).toEqual([...VEHICLE_CLASSES]);
      expect(PY_CONSTANTS.RENDERED_VEHICLE_TYPES).toEqual([...RENDERED_VEHICLE_TYPES]);
      expect(PY_CONSTANTS.COMPARABILITY_FIELDS).toEqual([...COMPARABILITY_FIELDS]);
    });

    it('RENDERED_VEHICLE_TYPES is the vehicle classes followed by bus, with no bus class', () => {
      expect(PY_CONSTANTS.RENDERED_VEHICLE_TYPES).toEqual([...VEHICLE_CLASSES, 'bus']);
      expect(PY_CONSTANTS.VEHICLE_CLASSES).not.toContain('bus');
    });

    it('FIELD_ERROR_CODES carries the same codes, each non-retryable', () => {
      const field = PY_CONSTANTS.FIELD_ERROR_CODES as Record<string, { retryable: boolean }>;
      expect(new Set(Object.keys(field))).toEqual(new Set(Object.keys(FIELD_ERROR_CODES)));
      for (const [code, entry] of Object.entries(field)) {
        expect(entry.retryable, code).toBe(false);
      }
    });

    it('PERMISSION_MATRIX has one row per role, each keyed by every permission', () => {
      const matrix = PY_CONSTANTS.PERMISSION_MATRIX as Record<string, Record<string, string>>;
      expect(new Set(Object.keys(matrix))).toEqual(new Set(ROLES));
      for (const role of ROLES) {
        const rowKeys = Object.keys(matrix[role] ?? {});
        expect(new Set(rowKeys), role).toEqual(new Set(PERMISSIONS));
      }
    });
  });
});
