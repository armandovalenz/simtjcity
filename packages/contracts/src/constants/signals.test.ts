// Signal constants (3d-sumo-scene Requirement 5.7, A-04): the starting values, the derived
// bounds, and TS/Python parity of the two that are not in `BOUNDS`.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BOUNDS, MAX_RESULT_URLS, MAX_TLS_LINK_COUNT } from './bounds.js';
import {
  DEFAULT_SIGNAL_HEAD_LIMIT,
  MAX_SIGNAL_CHANGES_PER_CHUNK,
  MAX_SIGNAL_CHUNK_BYTES,
  MAX_SIGNAL_STATE_KEYS,
  MAX_SIGNALS_PER_CHUNK,
  SIGNAL_CHUNK_SECONDS,
} from './signals.js';
import { CONNECTION_STATES } from '../network/network-geometry.js';

const PY = JSON.parse(
  readFileSync(new URL('../../fixtures/parity/py/constants.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

describe('Feature: 3d-sumo-scene, signal constants (Requirement 5.7)', () => {
  it('pins the A-04 starting values', () => {
    expect(SIGNAL_CHUNK_SECONDS).toBe(600);
    expect(MAX_SIGNAL_CHANGES_PER_CHUNK).toBe(20_000);
    expect(MAX_SIGNAL_CHUNK_BYTES).toBe(8 * 1024 * 1024);
    expect(DEFAULT_SIGNAL_HEAD_LIMIT).toBe(4_096);
  });
  it('puts the four bounds in BOUNDS and lets MAX_RESULT_URLS hold trajectory, signal, metrics and edge keys', () => {
    expect(BOUNDS.MAX_SIGNAL_STATE_KEYS).toBe(MAX_SIGNAL_STATE_KEYS);
    expect(BOUNDS.MAX_SIGNALS_PER_CHUNK).toBe(MAX_SIGNALS_PER_CHUNK);
    expect(BOUNDS.MAX_SIGNAL_CHANGES_PER_CHUNK).toBe(MAX_SIGNAL_CHANGES_PER_CHUNK);
    expect(BOUNDS.MAX_SIGNAL_CHUNK_BYTES).toBe(MAX_SIGNAL_CHUNK_BYTES);
    expect(MAX_RESULT_URLS).toBe(BOUNDS.MAX_TRAJECTORY_KEYS + MAX_SIGNAL_STATE_KEYS + 2);
    expect(MAX_TLS_LINK_COUNT).toBe(BOUNDS.MAX_TLS_LINK_INDEX + 1);
  });
  it('a run of the maximum duration fits MAX_SIGNAL_STATE_KEYS chunks', () => {
    expect(Math.ceil(BOUNDS.MAX_RUN_DURATION_SECONDS / SIGNAL_CHUNK_SECONDS)).toBeLessThanOrEqual(
      MAX_SIGNAL_STATE_KEYS,
    );
  });
  it('equals the Python-dumped values (parity)', () => {
    expect(PY['SIGNAL_CHUNK_SECONDS']).toBe(SIGNAL_CHUNK_SECONDS);
    expect(PY['DEFAULT_SIGNAL_HEAD_LIMIT']).toBe(DEFAULT_SIGNAL_HEAD_LIMIT);
    expect(PY['CONNECTION_STATES']).toEqual([...CONNECTION_STATES]);
    for (const name of [
      'MAX_SIGNAL_STATE_KEYS',
      'MAX_SIGNALS_PER_CHUNK',
      'MAX_SIGNAL_CHANGES_PER_CHUNK',
      'MAX_SIGNAL_CHUNK_BYTES',
      'MAX_TLS_LINK_COUNT',
      'MAX_ARTIFACT_CHECKSUMS',
      'MAX_RESULT_URLS',
    ] as const) {
      expect(PY[name], name).toBe(BOUNDS[name]);
    }
  });
});
