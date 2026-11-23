// Terrain_Controller (Requirement 14). Terrain is a visual layer only: off by default, never
// touches the clock (14.8), and nothing is persisted (14.17). The `raster-dem` source `simtj-terrain`
// is registered by the shell Map_Provider; this controller owns `setTerrain` and the exaggeration.
import { TERRAIN_EXAGGERATION } from '@simtj/playback';
import { TERRAIN_SOURCE_ID } from '../../../shared';
import type { ClientLogger } from '../../../shared/logging/types';
import { tolerateRemovedMap } from '../layers/map-removed';
import { buildPlaybackLog } from '../logging';

export type TerrainState = 'unavailable' | 'off' | 'on' | 'failed';

export interface TerrainController {
  state(): TerrainState;
  setOn(on: boolean): void;
  onChange(fn: () => void): () => void;
  dispose(): void;
}

interface SourceEvent {
  sourceId?: string;
  isSourceLoaded?: boolean;
}

export interface TerrainMap {
  setTerrain(spec: { source: string; exaggeration: number } | null): unknown;
  on(type: 'error' | 'sourcedata', listener: (e: SourceEvent) => void): unknown;
  off(type: 'error' | 'sourcedata', listener: (e: SourceEvent) => void): unknown;
}

export function createTerrainController(
  map: TerrainMap,
  terrainSourceId: string | null,
  logger: ClientLogger,
): TerrainController {
  let state: TerrainState = terrainSourceId === null ? 'unavailable' : 'off';
  let sourceError = false;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const fn of [...listeners]) fn();
  };

  const fail = (): void => {
    map.setTerrain(null);
    state = 'failed';
    logger.log(buildPlaybackLog('PLAYBACK_TERRAIN_UNAVAILABLE', {}));
    notify();
  };

  const onError = (e: SourceEvent): void => {
    if (e.sourceId !== TERRAIN_SOURCE_ID) return;
    sourceError = true;
    if (state === 'on') fail();
  };
  const onSourceData = (e: SourceEvent): void => {
    if (e.sourceId === TERRAIN_SOURCE_ID && e.isSourceLoaded === true) sourceError = false;
  };
  map.on('error', onError);
  map.on('sourcedata', onSourceData);

  return {
    state: () => state,
    setOn(on) {
      if (state === 'unavailable') return;
      if (on) {
        if (state === 'on') return;
        // An earlier TileJSON error counts as a failure of turning terrain on (14.7).
        if (sourceError) {
          fail();
          return;
        }
        map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: TERRAIN_EXAGGERATION });
        state = 'on';
      } else {
        if (state === 'off') return;
        map.setTerrain(null);
        state = 'off';
      }
      notify();
    },
    onChange(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    dispose() {
      map.off('error', onError);
      map.off('sourcedata', onSourceData);
      if (state === 'on') {
        tolerateRemovedMap(() => {
          map.setTerrain(null);
        });
      }
      listeners.clear();
    },
  };
}
