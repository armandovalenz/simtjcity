// Camera_Panel (Requirements 21.5, 21.11, 21.20, 21.22). A fieldset of native buttons, one for every
// operation of the camera keys, so no camera operation needs a pointer or a letter key. "Resume
// follow" shows exactly when the mode is `free` and a vehicle can be resumed. Controls here need only
// `run.replay`: the panel is rendered only with a replayable run, like the other replay controls.
import { useSyncExternalStore, type KeyboardEvent, type ReactElement } from 'react';
import { useT } from '../../../shared';
import type { PlaybackKey } from '../playback-key';
import { CAMERA_OPS, type CameraOpName } from './camera-keymap';
import { runCameraKey } from './camera-keys';
import type { CameraController } from './camera-controller';
import { ReduceMotionToggle } from './ReduceMotionToggle';
import type { ReducedMotion } from './use-reduced-motion';

const OP_BUTTONS: readonly { op: CameraOpName; label: PlaybackKey }[] = [
  { op: 'panUp', label: 'playback.camera.panUp' },
  { op: 'panDown', label: 'playback.camera.panDown' },
  { op: 'panLeft', label: 'playback.camera.panLeft' },
  { op: 'panRight', label: 'playback.camera.panRight' },
  { op: 'rotateLeft', label: 'playback.camera.rotateLeft' },
  { op: 'rotateRight', label: 'playback.camera.rotateRight' },
  { op: 'tiltUp', label: 'playback.camera.tiltUp' },
  { op: 'tiltDown', label: 'playback.camera.tiltDown' },
  { op: 'zoomIn', label: 'playback.camera.zoomIn' },
  { op: 'zoomOut', label: 'playback.camera.zoomOut' },
  { op: 'reset', label: 'playback.camera.reset' },
];

export interface CameraPanelProps {
  controller: CameraController;
  motion: ReducedMotion;
}

export function CameraPanel({ controller, motion }: CameraPanelProps): ReactElement {
  const t = useT();
  useSyncExternalStore(controller.subscribe, controller.version);
  const mode = controller.state();
  const following = mode.mode === 'follow';
  const canResume = mode.mode === 'free' && mode.resumeVehicleId !== null;
  const hasVehicle = controller.hasVisibleVehicle();
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    runCameraKey(e, controller);
  };
  return (
    <fieldset onKeyDown={onKeyDown}>
      <legend>{t('playback.camera.group')}</legend>
      {OP_BUTTONS.map(({ op, label }) => (
        <button
          key={op}
          type="button"
          onClick={() => {
            controller.perform(CAMERA_OPS[op]);
          }}
        >
          {t(label)}
        </button>
      ))}
      <button
        type="button"
        onClick={() => {
          if (following) controller.stopFollow();
          else controller.startFollowNearest();
        }}
      >
        {following ? t('playback.focus.stopFollowing') : t('playback.focus.followNearest')}
      </button>
      {canResume ? (
        <button
          type="button"
          onClick={() => {
            controller.resumeFollow();
          }}
        >
          {t('playback.focus.resumeFollow')}
        </button>
      ) : null}
      <fieldset>
        <legend>{t('playback.camera.presets.group')}</legend>
        {(
          [
            ['overview', 'playback.camera.presets.overview'],
            ['streetLevel', 'playback.camera.presets.streetLevel'],
            ['topDown', 'playback.camera.presets.topDown'],
          ] as const
        ).map(([preset, label]) => (
          <button
            key={preset}
            type="button"
            onClick={() => {
              controller.applyPreset(preset);
            }}
          >
            {t(label)}
          </button>
        ))}
        <button
          type="button"
          disabled={!hasVehicle}
          aria-describedby={hasVehicle ? undefined : 'pb-preset-follow-note'}
          onClick={() => {
            controller.startFollowNearest();
          }}
        >
          {t('playback.camera.presets.follow')}
        </button>
        {hasVehicle ? null : (
          <span id="pb-preset-follow-note">{t('playback.camera.presets.noVehicle')}</span>
        )}
      </fieldset>
      <ReduceMotionToggle motion={motion} />
    </fieldset>
  );
}
