// Performance marks (Requirement 14.1 to 14.3). Each measurement is logged through `editorLog` with
// its event name and `durationMs` only: no feature ID, no value, no URL (13.4). The clock is the
// browser's `performance.now()`, injected so tests can drive it.
import type { EditorLogEntry } from './editor-log';

export type PerfEvent =
  | 'editor.perf.firstOverlay'
  | 'editor.perf.clickToHighlight'
  | 'editor.perf.editTransition'
  | 'editor.perf.boxUpdate'
  | 'editor.perf.demandTransition'
  | 'editor.perf.parse.roads'
  | 'editor.perf.parse.featureIndex'
  | 'editor.perf.parse.networkGeometry';

export interface PerfClock {
  now(): number;
}

export const browserClock: PerfClock = {
  now: () => (typeof performance === 'undefined' ? Date.now() : performance.now()),
};

/** A finished measurement as a log entry: the event and its rounded duration, nothing else. */
export function perfEntry(event: PerfEvent, startedAt: number, clock: PerfClock): EditorLogEntry {
  const durationMs = Math.max(0, Math.round((clock.now() - startedAt) * 100) / 100);
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
    try {
      performance.mark(`${event}:end`);
    } catch {
      // A mark is a convenience for the browser's tools; the log entry is the measurement.
    }
  }
  return { event, durationMs };
}

/** Which reducer transitions are timed, and under which name. */
export function perfEventFor(type: string): PerfEvent | null {
  if (type === 'edit' || type === 'undo' || type === 'redo') return 'editor.perf.editTransition';
  if (type === 'studyAreaBox') return 'editor.perf.boxUpdate';
  if (
    type === 'trafficInputSet' ||
    type === 'demandCellEdited' ||
    type === 'demandRowAdded' ||
    type === 'demandRowRemoved' ||
    type === 'demandTimeProfile' ||
    type === 'demandSeed'
  ) {
    return 'editor.perf.demandTransition';
  }
  return null;
}
