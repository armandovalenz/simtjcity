// Closed log type (Requirements 13.4, 17.22, 22.30, 25.18). Only these keys compile, so goal text,
// scenario names, patch set bodies, OD values, presigned URLs and tokens cannot be logged.
import type { LogEntry, LogLevel } from '../../../shared';

export interface EditorLogEntry {
  readonly level?: LogLevel;
  readonly event: string;
  readonly projectId?: string;
  readonly areaId?: string;
  readonly scenarioId?: string;
  readonly scenarioVersionId?: string;
  readonly correlationId?: string;
  readonly operationCount?: number;
  readonly issueCodes?: readonly string[];
  readonly durationMs?: number;
  readonly failureCategory?: string;
  readonly demandBuildId?: string;
  readonly zoneSetRevisionId?: string;
  readonly demandRevisionId?: string;
  readonly odCellCount?: number;
  /** `StudyArea.defaultDemand.status` (27.15). */
  readonly defaultDemandStatus?: string;
}

const KEYS = [
  'event',
  'projectId',
  'areaId',
  'scenarioId',
  'scenarioVersionId',
  'correlationId',
  'operationCount',
  'issueCodes',
  'durationMs',
  'failureCategory',
  'demandBuildId',
  'zoneSetRevisionId',
  'demandRevisionId',
  'odCellCount',
  'defaultDemandStatus',
] as const;

/** Copies only the closed key set; anything else passed through a cast is dropped. */
export function editorLog(entry: EditorLogEntry): LogEntry {
  const out: Record<string, unknown> = {};
  const source = entry as unknown as Record<string, unknown>;
  for (const key of KEYS) {
    const value = source[key];
    if (value !== undefined) out[key] = Array.isArray(value) ? [...(value as unknown[])] : value;
  }
  return { ...out, level: entry.level ?? 'info', event: entry.event };
}
