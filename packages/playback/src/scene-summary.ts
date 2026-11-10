// Scene_Summary model (Requirements 6.6, 10.3, 10.6, 10.9, 14.16). Pure derivation
// of what the summary panel shows; the panel resolves labels through the catalog.
import type { GroupKey, VehicleGroups } from './grouper.js';

export interface SceneSummaryModel {
  mode: 'LIVE' | 'REPLAY' | 'NO_RUN';
  timeText: string;
  durationText: string;
  shownCount: number;
  totalCount: number;
  perGroup: readonly { key: GroupKey; count: number }[];
  selected: {
    kind: 'edge' | 'junction';
    id: string;
    name: string | null;
    /**
     * Per-feature metrics come from the `EdgeMetrics` contract (X-02, A-01), which does
     * not exist yet; until it does, the metrics are always unavailable.
     */
    metrics: 'unavailable';
  } | null;
  terrainNote: boolean;
}

/** `HH:MM:SS`, floored, from 0 up to `24:00:00`. */
export function formatSimTime(seconds: number): string {
  const whole = Number.isFinite(seconds) ? Math.min(86_400, Math.max(0, Math.floor(seconds))) : 0;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(Math.floor(whole / 3600))}:${pad(Math.floor((whole % 3600) / 60))}:${pad(whole % 60)}`;
}

export function buildSceneSummary(i: {
  groups: VehicleGroups;
  totalCount: number;
  timeSeconds: number;
  durationSeconds: number;
  mode: SceneSummaryModel['mode'];
  selected: SceneSummaryModel['selected'];
  terrainOn: boolean;
}): SceneSummaryModel {
  const perGroup = i.groups.order
    .map((key) => ({ key, count: i.groups.counts.get(key) ?? 0 }))
    .filter((g) => g.count > 0);
  return {
    mode: i.mode,
    timeText: formatSimTime(i.timeSeconds),
    durationText: formatSimTime(i.durationSeconds),
    shownCount: perGroup.reduce((sum, g) => sum + g.count, 0),
    totalCount: i.totalCount,
    perGroup,
    selected: i.selected,
    terrainNote: i.terrainOn,
  };
}
