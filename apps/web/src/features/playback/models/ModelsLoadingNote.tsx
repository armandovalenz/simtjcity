// "Loading 3D models…" (Requirements 24.11, 25.11): shown only when a load is slow, as a status
// line, so a fast local load never flashes it. Plain text, no live announcement beyond `status`.
// It is a normal block: the view places it in the notices column over the map.
import type { ReactElement } from 'react';
import { useSceneT } from '../scene/scene-catalog';
import { SURFACE } from '../ui/classes';
import { MODELS_SLOW_MS, useSlowFlag } from './use-slow-flag';

export function ModelsLoadingNote({ loading }: { loading: boolean }): ReactElement | null {
  const st = useSceneT();
  const slow = useSlowFlag(loading, MODELS_SLOW_MS);
  if (!loading || !slow) return null;
  return (
    <p
      role="status"
      data-testid="models-loading"
      className={`${SURFACE} pointer-events-auto m-0 px-3 py-1 text-sm`}
    >
      {st('scene.modelsLoading')}
    </p>
  );
}
