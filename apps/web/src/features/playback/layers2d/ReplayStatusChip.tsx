// ReplayStatusChip: the "rendering is in progress" chip of the 2D replay, for the shell to place in
// its layout next to the controls and the disclosure (the 2D layer renders no DOM of its own, A-25).
// The same chip and the same pure `sceneStatus` decision as the 3D view: "Loading vehicles…" while a
// chunk the playhead needs is loading, "No vehicles at this time" when none is active, and nothing
// once the vehicles are ready or when the load failed (the replay failure path says that). The 2D
// view has no Road_Guard and the shell owns its map, so the map-loading and hidden-vehicle states do
// not apply here.
import type { ReactElement } from 'react';
import { useReplaySessionInternal } from '../replay/ReplaySessionProvider';
import { VehicleDataIndicator } from '../ui/VehicleDataIndicator';

export function ReplayStatusChip(): ReactElement {
  const s = useReplaySessionInternal();
  return (
    <VehicleDataIndicator
      loader={s.loader}
      loaderVersion={s.loaderVersion}
      chunkCount={s.session.results?.manifest.trajectoryKeys.length ?? 0}
      clock={s.clock}
      active={
        s.view.replayable &&
        s.vm.layers.has('vehicles') &&
        (s.session.replay === 'loading' || s.session.replay === 'ready')
      }
      overlayVisible={false}
    />
  );
}
