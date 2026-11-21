// Camera_Panel (Requirements 21.5, 21.11, 21.20, 21.22). A fieldset of native buttons, one for every
// operation of the camera keys, so no camera operation needs a pointer or a letter key. "Resume
// follow" shows exactly when the mode is `free` and a vehicle can be resumed. Controls here need only
// `run.replay`: the panel is rendered only with a replayable run, like the other replay controls.
import { useSyncExternalStore, type KeyboardEvent, type ReactElement } from 'react';
import { usePlaybackT, type PlaybackKey } from '../pending-catalog';
import { CAMERA_OPS, type CameraOpName } from './camera-keymap';
import { runCameraKey } from './camera-keys';
import type { CameraController } from './camera-controller';
import { ReduceMotionToggle } from './ReduceMotionToggle';
import type { ReducedMotion } from './use-reduced-motion';

const OP_BUTTONS: readonly { op: CameraOpName; label: PlaybackKey }[] = [
  { op: 'panUp', label: 'camera.panUp' },
  { op: 'panDown', label: 'camera.panDown' },
  { op: 'panLeft', label: 'camera.panLeft' },
  { op: 'panRight', label: 'camera.panRight' },
  { op: 'rotateLeft', label: 'camera.rotateLeft' },
  { op: 'rotateRight', label: 'camera.rotateRight' },
  { op: 'tiltUp', label: 'camera.tiltUp' },
  { op: 'tiltDown', label: 'camera.tiltDown' },
  { op: 'zoomIn', label: 'camera.zoomIn' },
  { op: 'zoomOut', label: 'camera.zoomOut' },
  { op: 'reset', label: 'camera.reset' },
];

export interface CameraPanelProps {
  controller: CameraController;
  motion: ReducedMotion;
}

export function CameraPanel({ controller, motion }: CameraPanelProps): ReactElement {
  const t = usePlaybackT();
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
      <legend>{t('camera.group')}</legend>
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
        {following ? t('focus.stopFollowing') : t('focus.followNearest')}
      </button>
      {canResume ? (
        <button
          type="button"
          onClick={() => {
            controller.resumeFollow();
          }}
        >
          {t('focus.resumeFollow')}
        </button>
      ) : null}
      <fieldset>
        <legend>{t('camera.presets.group')}</legend>
        {(
          [
            ['overview', 'camera.presets.overview'],
            ['streetLevel', 'camera.presets.streetLevel'],
            ['topDown', 'camera.presets.topDown'],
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
          {t('camera.presets.follow')}
        </button>
        {hasVehicle ? null : (
          <span id="pb-preset-follow-note">{t('camera.presets.noVehicle')}</span>
        )}
      </fieldset>
      <ReduceMotionToggle motion={motion} />
    </fieldset>
  );
}
