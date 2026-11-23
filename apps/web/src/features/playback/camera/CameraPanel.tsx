// Camera_Panel, grouped for the floating right panel: Pan, Orbit (rotate and tilt), Zoom and reset,
// quick actions, quick views and the Reduce camera motion preference. (Requirements 21.5, 21.11, 21.20, 21.22). A fieldset of native buttons, one for every
// operation of the camera keys, so no camera operation needs a pointer or a letter key. "Resume
// follow" shows exactly when the mode is `free` and a vehicle can be resumed. Controls here need only
// `run.replay`: the panel is rendered only with a replayable run, like the other replay controls.
import { useSyncExternalStore, type KeyboardEvent, type ReactElement } from 'react';
import { Icon, IconButton, useT, type IconName } from '../../../shared';
import { TEXT_BUTTON } from '../ui/classes';
import { useOverlayT } from '../ui/overlay-catalog';
import type { PlaybackKey } from '../playback-key';
import { CAMERA_OPS, type CameraOpName } from './camera-keymap';
import { runCameraKey } from './camera-keys';
import type { CameraController } from './camera-controller';
import { ReduceMotionToggle } from './ReduceMotionToggle';
import type { ReducedMotion } from './use-reduced-motion';

type OpGroup = readonly { op: CameraOpName; label: PlaybackKey; icon: IconName }[];

const PAN_BUTTONS: OpGroup = [
  { op: 'panUp', label: 'playback.camera.panUp', icon: 'arrow-up' },
  { op: 'panLeft', label: 'playback.camera.panLeft', icon: 'arrow-left' },
  { op: 'panDown', label: 'playback.camera.panDown', icon: 'arrow-down' },
  { op: 'panRight', label: 'playback.camera.panRight', icon: 'arrow-right' },
];
const ORBIT_BUTTONS: OpGroup = [
  { op: 'rotateLeft', label: 'playback.camera.rotateLeft', icon: 'rotate-ccw' },
  { op: 'rotateRight', label: 'playback.camera.rotateRight', icon: 'rotate-cw' },
  { op: 'tiltUp', label: 'playback.camera.tiltUp', icon: 'chevron-up' },
  { op: 'tiltDown', label: 'playback.camera.tiltDown', icon: 'chevron-down' },
];
const ZOOM_BUTTONS: OpGroup = [
  { op: 'zoomIn', label: 'playback.camera.zoomIn', icon: 'zoom-in' },
  { op: 'zoomOut', label: 'playback.camera.zoomOut', icon: 'zoom-out' },
  { op: 'reset', label: 'playback.camera.reset', icon: 'locate' },
];

export interface CameraPanelProps {
  controller: CameraController;
  motion: ReducedMotion;
  /** Called when a button had nothing to act on (no vehicle to follow), for a snackbar. */
  onNotice?: (notice: 'noVehicle') => void;
}

export function CameraPanel({ controller, motion, onNotice }: CameraPanelProps): ReactElement {
  const t = useT();
  const ot = useOverlayT();
  useSyncExternalStore(controller.subscribe, controller.version);
  const mode = controller.state();
  const following = mode.mode === 'follow';
  const canResume = mode.mode === 'free' && mode.resumeVehicleId !== null;
  const hasVehicle = controller.hasVisibleVehicle();
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    runCameraKey(e, controller);
  };
  const opGroup = (label: string, buttons: OpGroup): ReactElement => (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted">{label}</span>
      <div role="group" aria-label={label} className="flex flex-wrap gap-1">
        {buttons.map(({ op, label: name, icon }) => (
          <IconButton
            key={op}
            icon={icon}
            label={t(name)}
            variant="secondary"
            onClick={() => {
              controller.perform(CAMERA_OPS[op]);
            }}
          />
        ))}
      </div>
    </div>
  );
  return (
    <fieldset onKeyDown={onKeyDown} className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
      <legend className="sr-only">{t('playback.camera.group')}</legend>
      {opGroup(ot('ui.camera.pan'), PAN_BUTTONS)}
      {opGroup(ot('ui.camera.orbit'), ORBIT_BUTTONS)}
      {opGroup(ot('ui.camera.zoom'), ZOOM_BUTTONS)}
      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted">{ot('ui.camera.quick')}</span>
        <button
          type="button"
          className={TEXT_BUTTON}
          onClick={() => {
            if (following) controller.stopFollow();
            else if (!controller.hasVisibleVehicle()) onNotice?.('noVehicle');
            else controller.startFollowNearest();
          }}
        >
          <Icon name="car" />
          {following ? t('playback.focus.stopFollowing') : t('playback.focus.followNearest')}
        </button>
        {canResume ? (
          <button
            type="button"
            className={TEXT_BUTTON}
            onClick={() => {
              controller.resumeFollow();
            }}
          >
            <Icon name="locate" />
            {t('playback.focus.resumeFollow')}
          </button>
        ) : null}
      </div>
      <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
        <legend className="mb-1 p-0 text-xs font-medium text-muted">
          <Icon name="camera" size={14} className="me-1 inline align-text-bottom" />
          {t('playback.camera.presets.group')}
        </legend>
        <div className="flex flex-wrap gap-1">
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
              className={TEXT_BUTTON}
              onClick={() => {
                controller.applyPreset(preset);
              }}
            >
              {t(label)}
            </button>
          ))}
          <button
            type="button"
            className={TEXT_BUTTON}
            disabled={!hasVehicle}
            aria-describedby={hasVehicle ? undefined : 'pb-preset-follow-note'}
            onClick={() => {
              controller.startFollowNearest();
            }}
          >
            <Icon name="car" />
            {t('playback.camera.presets.follow')}
          </button>
        </div>
        {hasVehicle ? null : (
          <span id="pb-preset-follow-note" className="text-xs text-muted">
            {t('playback.camera.presets.noVehicle')}
          </span>
        )}
      </fieldset>
      <ReduceMotionToggle motion={motion} />
    </fieldset>
  );
}
