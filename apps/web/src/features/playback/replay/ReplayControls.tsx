// ReplayControls (task 31.3): the Playback_Controls bound to the Replay_Session clock, including the
// Repeat_Toggle and the `HH:MM:SS de HH:MM:SS` chronometer. It renders in the app layout around the
// map, outside the `role="img"` wrapper (A-25), for the 2D view and the 3D view alike.
import type { ReactElement } from 'react';
import { PlaybackControls } from '../controls/PlaybackControls';
import { useReplaySessionInternal } from './ReplaySessionProvider';

export function ReplayControls(): ReactElement {
  const { clock, view, sampleInterval, waitingChunk } = useReplaySessionInternal();
  if (clock === null || !view.replayable) return <></>;
  return (
    <PlaybackControls
      clock={clock}
      sampleIntervalSeconds={sampleInterval}
      waitingChunkIndex={waitingChunk}
    />
  );
}
