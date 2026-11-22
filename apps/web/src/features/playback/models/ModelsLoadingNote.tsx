// "Loading 3D models…" (Requirements 24.11, 25.11): shown only when a load is slow, as a status
// line, so a fast local load never flashes it. Plain text, no live announcement beyond `status`.
import type { ReactElement } from 'react';
import { useSceneT } from '../scene/scene-catalog';
import { MODELS_SLOW_MS, useSlowFlag } from './use-slow-flag';

export function ModelsLoadingNote({ loading }: { loading: boolean }): ReactElement | null {
  const st = useSceneT();
  const slow = useSlowFlag(loading, MODELS_SLOW_MS);
  if (!loading || !slow) return null;
  return (
    <p
      role="status"
      data-testid="models-loading"
      className="m-0 rounded bg-surface/90 px-2 py-1 text-sm"
      style={{ position: 'absolute', bottom: 8, right: 8, zIndex: 2 }}
    >
      {st('scene.modelsLoading')}
    </p>
  );
}
