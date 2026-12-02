// React binding of the bridge controller for `SceneLayers`: mounts the Bridge_Layer while the
// "Bridges and overpasses" switch is on, feeds it the network edges, and hands the height field to
// the vehicle and congestion layers through a getter (read per frame, never a re-render).
import { useEffect, useRef, useState } from 'react';
import { TERRAIN_EXAGGERATION } from '@simtj/playback';
import type { ClientLogger } from '../../../shared/logging/types';
import type { MlMap } from '../../../shared/map/maplibre';
import type { RoadsIndex } from '../session/roads';
import { createElevationSampler } from '../terrain/elevation-sampler';
import {
  mountBridges,
  type BridgeController,
  type BridgeMap,
  type BridgeStats,
} from './bridge-controller';
import { EMPTY_FIELD, type BridgeHeightField, type MatchEdge } from './bridge-match';

export interface UseBridgesOptions {
  ready: boolean;
  map: MlMap | null;
  on: boolean;
  origin: readonly [number, number];
  roads: RoadsIndex | null;
  logger: ClientLogger;
  onError: (e: unknown) => void;
}

export interface BridgesHandle {
  /** The current height field (EMPTY_FIELD while off). */
  field: () => BridgeHeightField;
  /** Edges lifted onto a deck; a new set means the congestion ribbons need densified buffers. */
  edges: ReadonlySet<string>;
  invalidateGround: () => void;
  stats: () => BridgeStats | null;
}

const NO_EDGES: ReadonlySet<string> = new Set();

/** Pure. Network edges as the matcher reads them (junction-internal edges skipped). */
export function matchEdgesOf(roads: RoadsIndex | null): MatchEdge[] {
  if (roads === null) return [];
  return roads.features.flatMap((f) =>
    f.kind === 'edge' && f.geometry.type === 'LineString' && !f.id.startsWith(':')
      ? [{ id: f.id, coords: f.geometry.coordinates, laneCount: f.laneCount }]
      : [],
  );
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
  a.size === b.size && [...a].every((x) => b.has(x));

export function useBridges(o: UseBridgesOptions): BridgesHandle {
  const fieldRef = useRef<BridgeHeightField>(EMPTY_FIELD);
  const controller = useRef<BridgeController | null>(null);
  const [edges, setEdges] = useState<ReadonlySet<string>>(NO_EDGES);
  const latest = useRef(o);
  latest.current = o;
  const { ready, map, on } = o;
  useEffect(() => {
    if (!ready || map === null || !on) return undefined;
    const c = mountBridges({
      map: map as unknown as BridgeMap,
      origin: [o.origin[0], o.origin[1]],
      ground: () => {
        if (map.getTerrain() === null) return null;
        const sampler = createElevationSampler(map);
        return (p) => {
          const e = sampler(p);
          return e === undefined ? undefined : e * TERRAIN_EXAGGERATION;
        };
      },
      onField: (field) => {
        fieldRef.current = field;
        setEdges((prev) => (sameSet(prev, field.edgeIds) ? prev : field.edgeIds));
      },
      onStats: (s) => {
        // Counts and a duration only: no geometry, no names.
        latest.current.logger.debug('bridges.built', {
          durationMs: Math.round(s.buildMs),
          chains: s.chains,
          approaches: s.approaches,
          matchedEdges: s.matchedEdges,
          triangles: s.triangles,
        });
      },
      onError: (e) => {
        latest.current.onError(e);
      },
    });
    controller.current = c;
    c.setEdges(matchEdgesOf(latest.current.roads));
    return () => {
      controller.current = null;
      c.dispose();
      fieldRef.current = EMPTY_FIELD;
      setEdges(NO_EDGES);
    };
  }, [ready, map, on, o.origin[0], o.origin[1]]);
  useEffect(() => {
    controller.current?.setEdges(matchEdgesOf(o.roads));
  }, [o.roads]);
  return {
    field: () => fieldRef.current,
    edges,
    invalidateGround: () => {
      controller.current?.invalidateGround();
    },
    stats: () => controller.current?.stats() ?? null,
  };
}
