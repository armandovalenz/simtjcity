// Horizon haze over the top of the map. MapLibre's own fog draws only from pitch 60 and only over
// terrain (opacity ramps 0 to 1 across 60 to 70 degrees), so at the normal replay pitch it is
// invisible. This gradient fades the distant ground (the top of a pitched view) into the same
// haze colour as the sky, and the fog. It is decorative: aria-hidden, no pointer
// events, no animation (so Reduced_Motion needs nothing), and two fixed strengths chosen from the
// pitch, never a transition. The labels and chips of the replay are DOM above it.
import { useEffect, useState, type ReactElement } from 'react';
import type { Map as MlMap } from 'maplibre-gl';

export type HazeLevel = 'none' | 'soft' | 'strong';

/** Pitch (degrees) from which the haze shows softly / fully. A top-down map has no distance. */
export const HAZE_SOFT_FROM_PITCH = 30;
export const HAZE_STRONG_FROM_PITCH = 55;

export function hazeLevel(pitchDegrees: number): HazeLevel {
  if (!Number.isFinite(pitchDegrees) || pitchDegrees < HAZE_SOFT_FROM_PITCH) return 'none';
  return pitchDegrees < HAZE_STRONG_FROM_PITCH ? 'soft' : 'strong';
}

type PitchMap = Pick<MlMap, 'on' | 'off'> & { getPitch?: () => number };

function readLevel(map: PitchMap | null): HazeLevel {
  if (map === null || typeof map.getPitch !== 'function') return 'none';
  try {
    return hazeLevel(map.getPitch());
  } catch {
    return 'none';
  }
}

export function SceneHaze({ map }: { map: MlMap | null }): ReactElement | null {
  const [level, setLevel] = useState<HazeLevel>(() => readLevel(map));
  useEffect(() => {
    const m = map as PitchMap | null;
    const read = (): void => {
      const next = readLevel(m);
      setLevel((prev) => (prev === next ? prev : next));
    };
    read();
    if (m === null) return undefined;
    m.on('pitch', read);
    m.on('load', read);
    return () => {
      try {
        m.off('pitch', read);
        m.off('load', read);
      } catch {
        // The map was removed first.
      }
    };
  }, [map]);
  if (level === 'none') return null;
  return (
    <div
      aria-hidden="true"
      data-testid="scene-haze"
      data-haze={level}
      className="simtj-haze pointer-events-none absolute inset-x-0 top-0"
    />
  );
}
