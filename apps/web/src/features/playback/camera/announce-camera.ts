// Turns a controller announcement (a key plus plain values) into one Live_Region message (21.7).
// The controller passes keys and class keys, never text, so every announced string comes from the
// catalog layer and none from the data.
import { announce, type Translated } from '../../../shared';
import type { PlaybackKey } from '../playback-key';
import type { AnnounceValues } from './camera-controller';

const PRESET_KEYS = {
  overview: 'playback.camera.presets.overview',
  streetLevel: 'playback.camera.presets.streetLevel',
  topDown: 'playback.camera.presets.topDown',
} as const satisfies Record<string, PlaybackKey>;

export interface AnnounceTranslators {
  t: (key: PlaybackKey, params?: Readonly<Record<string, string>>) => Translated;
  /** The label of a vehicle group key (`playback.vehicleType.<key>`). */
  vehicleLabel: (groupKey: string) => string;
}

export function announceCamera(
  tr: AnnounceTranslators,
  key: PlaybackKey,
  values: AnnounceValues = {},
): void {
  const params: Record<string, string> = {};
  if (values['vehicleKey'] !== undefined) params['vehicle'] = tr.vehicleLabel(values['vehicleKey']);
  const preset = values['preset'];
  if (preset !== undefined && preset in PRESET_KEYS) {
    params['preset'] = tr.t(PRESET_KEYS[preset as keyof typeof PRESET_KEYS]);
  }
  const reasonKey = values['reasonKey'];
  if (reasonKey !== undefined) {
    const name = values['name'] ?? '';
    const reason = tr.t(`playback.${reasonKey}` as PlaybackKey);
    params['target'] = name === '' ? reason : `${reason}: ${name}`;
  }
  announce(tr.t(key, params));
}
