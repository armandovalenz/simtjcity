// Message_Catalog strings of Replay 2D (design "Message_Catalog keys, Replay 2D"), held HERE until the
// serialized shell PR (task 33.2, X-12, `web-shell-agent`) adds them to `src/shared/i18n/*.json`: the
// catalog files are not this agent's to edit. The keys are the `playback.*` names the shell will use.
// `useReplayT` asks the shell catalog first, so once a key lands there it wins and this entry is dead;
// `catalog.test.ts` lists the keys still missing from the shell for the request.
import { useCallback } from 'react';
import { useLocale, type MessageKey, type Translated } from '../../../shared';
import { SHIPPED_CATALOGS, translate, type MessageParams } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';

export const REPLAY_CATALOG_EN = {
  repeat: 'Repeat',
  repeatOn: 'Repeat on',
  repeatOff: 'Repeat off',
  viewMode: 'View mode',
  view2d: '2D',
  view3d: '3D',
  viewAnnounce2d: '2D view',
  viewAnnounce3d: '3D view',
  replay2dUnavailable: '2D replay is available after the run succeeds.',
  replay2dDisclosure: 'Simulated vehicles over synthetic demand, not observed traffic.',
  'legend.title': 'Vehicles on the map',
  'legend.car': 'Car or taxi',
  'legend.truck': 'Truck, delivery van or tractor-trailer',
  'legend.bus': 'Bus or coach',
  'legend.generic': 'Other vehicle',
  'legend.count': '{count} vehicles',
} as const;

export type ReplayKey = keyof typeof REPLAY_CATALOG_EN;

export const REPLAY_CATALOG_ES: Readonly<Record<ReplayKey, string>> = {
  repeat: 'Repetir',
  repeatOn: 'Repetición activada',
  repeatOff: 'Repetición desactivada',
  viewMode: 'Modo de vista',
  view2d: '2D',
  view3d: '3D',
  viewAnnounce2d: 'Vista 2D',
  viewAnnounce3d: 'Vista 3D',
  replay2dUnavailable:
    'La repetición en 2D está disponible cuando la corrida termina correctamente.',
  replay2dDisclosure: 'Vehículos simulados con demanda sintética, no tráfico observado.',
  'legend.title': 'Vehículos en el mapa',
  'legend.car': 'Automóvil o taxi',
  'legend.truck': 'Camión, camioneta de reparto o tractocamión',
  'legend.bus': 'Autobús',
  'legend.generic': 'Otro vehículo',
  'legend.count': '{count} vehículos',
};

const LOCAL: Readonly<Record<Locale, Record<string, Record<string, string>>>> = {
  'en-US': { playback: REPLAY_CATALOG_EN },
  'es-MX': { playback: REPLAY_CATALOG_ES },
};

/** `translate` for a Replay key: the shell catalog wins when it has the key, else this file. */
export function translateReplay(
  locale: Locale,
  key: ReplayKey,
  params?: MessageParams,
): Translated {
  const shellKey = `playback.${key}` as MessageKey;
  const shell = translate(SHIPPED_CATALOGS[locale], shellKey, params);
  if (shell !== (shellKey as string)) return shell;
  return translate(LOCAL[locale], shellKey, params);
}

export function useReplayT(): (key: ReplayKey, params?: MessageParams) => Translated {
  const [locale] = useLocale();
  return useCallback(
    (key: ReplayKey, params?: MessageParams) => translateReplay(locale, key, params),
    [locale],
  );
}
