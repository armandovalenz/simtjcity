// Message_Catalog strings of the Loading_Overlay (Requirement 26), held HERE until web-shell-agent adds
// them to `src/shared/i18n/*.json` (request X-23): the shell catalog is not this agent's to edit. Each
// key is `playback.<key>` in the shell catalog. `translateLoading` asks the shell catalog first, so a
// key that lands there wins and its entry here is dead; same mechanism as `scene/scene-catalog.ts`.
import { useCallback } from 'react';
import { useLocale, type MessageKey, type Translated } from '../../../shared';
import { SHIPPED_CATALOGS, translate, type MessageParams } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';

export const LOADING_CATALOG_EN = {
  'loading.title': 'SimTJ City',
  'loading.subline': 'Simulated traffic · Replay',
  'loading.heading': 'Loading the 3D replay',
  'loading.headingCompact': 'Loading people and pets',
  'loading.step.replay': 'Replay data',
  'loading.step.vehicles': 'Vehicles',
  'loading.step.people': 'People and pets',
  'loading.state.pending': 'Pending',
  'loading.state.active': 'In progress',
  'loading.state.done': 'Done',
  'loading.state.failed': 'Failed',
  'loading.bytes': '{loaded} of {total} MB',
  'loading.bytesUnknown': '{loaded} MB',
  'loading.progressLabel': 'Loading progress',
  'loading.progressValue': '{percent}% loaded',
  'loading.progressUnknown': 'Loading, size not known yet',
  'loading.skip': 'Show now',
  'loading.skipHint': 'Anything still loading appears when it is ready.',
  'loading.announce.start': 'Loading the 3D replay.',
  'loading.announce.done': 'The 3D replay is ready.',
  'loading.announce.peopleStart': 'Loading people and pets.',
  'loading.announce.peopleDone': 'People and pets are ready.',
  'loading.modelsFailed': '3D models could not be loaded. Showing simple shapes.',
  'loading.flavour.1': 'Painting crosswalks…',
  'loading.flavour.2': 'Teaching taxis to honk…',
  'loading.flavour.3': 'Walking the dogs…',
  'loading.flavour.4': 'Timing the traffic lights…',
  'loading.flavour.5': 'Inflating bus tires…',
  'loading.flavour.6': 'Polishing the hubcaps…',
  'loading.flavour.7': 'Untangling the roundabouts…',
  'loading.flavour.8': 'Warming up the engines…',
  'loading.flavour.9': 'Sweeping the sidewalks…',
  'loading.flavour.10': 'Straightening the lane markings…',
  'loading.flavour.11': 'Asking pedestrians to wait for the green…',
  'loading.flavour.12': 'Fueling the delivery vans…',
  'loading.flavour.13': 'Hanging up the street signs…',
  'loading.flavour.14': 'Checking the bus stops…',
  'loading.flavour.15': 'Tuning the car radios…',
} as const;

export type LoadingKey = keyof typeof LOADING_CATALOG_EN;

/** The flavour lines in catalogue order; `flavourOrder` picks the order they are shown in. */
export const FLAVOUR_KEYS: readonly LoadingKey[] = (
  Object.keys(LOADING_CATALOG_EN) as LoadingKey[]
).filter((k) => k.startsWith('loading.flavour.'));

export const LOADING_CATALOG_ES: Readonly<Record<LoadingKey, string>> = {
  'loading.title': 'SimTJ City',
  'loading.subline': 'Tráfico simulado · Repetición',
  'loading.heading': 'Cargando la repetición en 3D',
  'loading.headingCompact': 'Cargando personas y mascotas',
  'loading.step.replay': 'Datos de la repetición',
  'loading.step.vehicles': 'Vehículos',
  'loading.step.people': 'Personas y mascotas',
  'loading.state.pending': 'Pendiente',
  'loading.state.active': 'En curso',
  'loading.state.done': 'Listo',
  'loading.state.failed': 'Con error',
  'loading.bytes': '{loaded} de {total} MB',
  'loading.bytesUnknown': '{loaded} MB',
  'loading.progressLabel': 'Progreso de la carga',
  'loading.progressValue': '{percent}% cargado',
  'loading.progressUnknown': 'Cargando, tamaño aún desconocido',
  'loading.skip': 'Mostrar ahora',
  'loading.skipHint': 'Lo que falte por cargar aparecerá cuando esté listo.',
  'loading.announce.start': 'Cargando la repetición en 3D.',
  'loading.announce.done': 'La repetición en 3D está lista.',
  'loading.announce.peopleStart': 'Cargando personas y mascotas.',
  'loading.announce.peopleDone': 'Las personas y mascotas están listas.',
  'loading.modelsFailed': 'No se pudieron cargar los modelos 3D. Se muestran formas simples.',
  'loading.flavour.1': 'Pintando los pasos peatonales…',
  'loading.flavour.2': 'Enseñando a los taxis a tocar el claxon…',
  'loading.flavour.3': 'Sacando a pasear a los perros…',
  'loading.flavour.4': 'Cronometrando los semáforos…',
  'loading.flavour.5': 'Inflando las llantas de los autobuses…',
  'loading.flavour.6': 'Puliendo los rines…',
  'loading.flavour.7': 'Desenredando las glorietas…',
  'loading.flavour.8': 'Calentando los motores…',
  'loading.flavour.9': 'Barriendo las banquetas…',
  'loading.flavour.10': 'Enderezando las marcas de carril…',
  'loading.flavour.11': 'Pidiendo a los peatones que esperen el verde…',
  'loading.flavour.12': 'Cargando combustible a las camionetas de reparto…',
  'loading.flavour.13': 'Colgando los letreros de las calles…',
  'loading.flavour.14': 'Revisando las paradas de autobús…',
  'loading.flavour.15': 'Sintonizando los radios de los autos…',
};

const LOCAL: Readonly<Record<Locale, Record<string, Record<string, string>>>> = {
  'en-US': { playback: LOADING_CATALOG_EN },
  'es-MX': { playback: LOADING_CATALOG_ES },
};

/** `translate` for a loading key: the shell catalog wins when it has the key, else this file. */
export function translateLoading(
  locale: Locale,
  key: LoadingKey,
  params?: MessageParams,
): Translated {
  const shellKey = `playback.${key}` as MessageKey;
  const shell = translate(SHIPPED_CATALOGS[locale], shellKey, params);
  if (shell !== (shellKey as string)) return shell;
  return translate(LOCAL[locale], shellKey, params);
}

export function useLoadingT(): (key: LoadingKey, params?: MessageParams) => Translated {
  const [locale] = useLocale();
  return useCallback(
    (key: LoadingKey, params?: MessageParams) => translateLoading(locale, key, params),
    [locale],
  );
}
