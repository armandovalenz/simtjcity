// Scene_Summary model (Requirements 6.6, 10.3, 10.6, 10.9, 14.16). Pure derivation
// of what the summary panel shows; the panel resolves labels through the catalog.
import type { EdgeMetricItem } from '@simtj/contracts';
import type { GroupKey, VehicleGroups } from './grouper.js';
import type { FocusKind } from './focus-targets.js';
import type { SceneMode, TransitMessage } from './scene/scene-mode.js';
import type { Appearance } from './scene/signal-color.js';

/** What the Scene_Summary says about the camera (21.8). */
export interface SceneSummaryCamera {
  mode: 'free' | 'follow' | 'focus';
  followed?: { key: GroupKey; speedMps: number; edgeName: string | null };
  focus?: { kind: FocusKind; id: string; edgeName: string | null };
}

/** The SUMO scene facts of the summary (3d-sumo-scene Requirements 9.5, 13.6, 16.2, 17.1). */
export interface SceneSummaryScene {
  /** `ABSENT` means the Simplified_Roads_Layer is shown instead of the SUMO geometry. */
  mode: SceneMode;
  lanes: number;
  junctions: number;
  signalizedJunctions: number;
  /** Heads per appearance at the current time; `null` unless `mode` is `STATES`. */
  signalCounts: Readonly<Record<Appearance, number>> | null;
  transit: TransitMessage;
}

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
    /** The contract's per-edge figures, or `'unavailable'` when there is no data. */
    metrics: EdgeMetricItem | 'unavailable';
  } | null;
  terrainNote: boolean;
  /** Present while the SUMO scene (or its fallback) is shown. */
  scene?: SceneSummaryScene;
  /** Ambient pedestrians, counted apart from every vehicle count (23.9, 23.23). */
  ambient: {
    count: number;
    /** Dogs walked by some figures, counted apart from the people (25.7). */ dogs?: number;
  } | null;
  camera: SceneSummaryCamera;
  /**
   * Vehicles active now that the Road_Guard did not draw (Requirement 30.11); `null` when no guard
   * is applied. They exist in the simulation and are not drawn.
   */
  hiddenByRoadGuard: number | null;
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
  scene?: SceneSummaryScene;
  ambientCount?: number | null;
  ambientDogCount?: number | null;
  camera?: SceneSummaryCamera;
  hiddenByRoadGuard?: number | null;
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
    ...(i.scene === undefined ? {} : { scene: i.scene }),
    ambient:
      i.ambientCount === null || i.ambientCount === undefined
        ? null
        : {
            count: i.ambientCount,
            ...(i.ambientDogCount === null || i.ambientDogCount === undefined
              ? {}
              : { dogs: i.ambientDogCount }),
          },
    camera: i.camera ?? { mode: 'free' },
    hiddenByRoadGuard: i.hiddenByRoadGuard ?? null,
  };
}
