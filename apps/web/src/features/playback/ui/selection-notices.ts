// What a selection notice from the controller turns into (Requirement 27.14): a snackbar, a
// Live_Region message, or both. Camera announcements (follow started, switched, stopped, target
// lost) are not here: they keep their one path, `onCameraAnnounce`, which speaks once and shows a
// silent snackbar, so nothing is announced twice.
import type { MessageKey, Translated } from '../../../shared';
import type { SelectionNotice } from '../camera/camera-controller';
import type { OverlayKey } from './overlay-catalog';

export interface NoticeEffect {
  /** An info snackbar; `resume` adds the "Resume follow" action. */
  snack?: { text: string; resume: boolean };
  /** A Live_Region message, for a change that has no snackbar. */
  announce?: Translated;
}

export interface NoticeTranslators {
  t: (key: MessageKey) => Translated;
  ot: (key: OverlayKey, params?: Record<string, string>) => Translated;
}

export function selectionNoticeEffect(n: SelectionNotice, tr: NoticeTranslators): NoticeEffect {
  const vehicle = tr.t(`playback.vehicleType.${n.vehicleKey}` as MessageKey);
  switch (n.kind) {
    case 'notSelectable':
      return { snack: { text: tr.ot('ui.snack.notSelectable'), resume: false } };
    case 'selected':
      // A plain selection is spoken, not shown: the card itself is the visible result.
      return { announce: tr.ot('ui.vehicle.selectedAnnounce', { vehicle, id: n.vehicleId }) };
    case 'vehicleBack':
      return {
        snack: { text: tr.ot('ui.snack.vehicleBack', { vehicle, id: n.vehicleId }), resume: true },
      };
  }
}
