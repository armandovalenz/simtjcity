// Message_Catalog strings of 3d-sumo-scene (design "Message_Catalog keys"), held HERE until the
// serialized shell PR (request X-01, `web-shell-agent`) adds them to `src/shared/i18n/*.json`: the
// catalog files are not this agent's to edit. Each key below is `playback.<key>` in the shell
// catalog. `translateScene` asks the shell catalog first, so once a key lands there it wins and
// this entry is dead; `scene-catalog.test.ts` lists the keys still missing from the shell.
import { useCallback } from 'react';
import { useLocale, type MessageKey, type Translated } from '../../../shared';
import { SHIPPED_CATALOGS, translate, type MessageParams } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';

export const SCENE_CATALOG_EN = {
  'scene.fallbackNote': 'Simplified view: this network revision does not include the SUMO geometry',
  'scene.roadsUnavailable': 'The road network could not be loaded.',
  'scene.geometryInvalid': 'The network data is invalid.',
  'scene.signalsUnavailable': 'Signal states are not available for this run.',
  'scene.noSignals': 'This network has no traffic signals.',
  'scene.signalsLoading': 'Loading signal states',
  'scene.signalChecksum': 'Signal data failed verification.',
  'scene.signalInvalid': 'Signal data is invalid.',
  'scene.signalSummary':
    'Signals: {red} red, {yellow} yellow, {green} green, {off} off, {unknown} unknown',
  'scene.laneSummary': '{lanes} lanes on {junctions} intersections',
  'scene.signalizedSummary': '{count} signalized intersections',
  'scene.schematicHeads': 'Signal heads are drawn at the stop line of each controlled lane.',
  'scene.simulatedNote':
    'Simulated vehicles and signals over synthetic demand, not observed traffic.',
  'scene.switchLanes': 'Lanes and markings',
  'scene.switchArrows': 'Direction arrows',
  'scene.switchSignals': 'Traffic signals',
  'scene.legendTitle': 'Vehicles',
  'scene.noTransit': 'There are no transit lines in this scenario.',
  'scene.transitUndetermined': 'Transit lines could not be determined for this run.',
  'scene.transitNoBus': 'This scenario has transit lines, but no bus ran in the simulated window.',
  'scene.transitHint': 'Add a transit line in the editor: choose the New bus route tool.',
  'scene.transitHintLink': 'Open the editor',
  'scene.headAppearance.red': 'red',
  'scene.headAppearance.yellow': 'yellow',
  'scene.headAppearance.green': 'green',
  'scene.headAppearance.off': 'off',
  'scene.headAppearance.unknown': 'no state',
  // Keys the design table does not list but the UI needs (to be added with X-01).
  'scene.switchesTitle': 'Scene layers',
  'scene.layerShown': '{layer} shown',
  'scene.layerHidden': '{layer} hidden',
  'scene.legendRow': '{label}: {count}',
  'scene.signalsLayerDescription':
    'Signal colors are simulated signal states over synthetic demand, not observed signals.',
  // ADR-014 models (Requirements 24.11, 25.9, 25.11), until the shell catalog adds them.
  'scene.modelsLoading': 'Loading 3D models…',
  'scene.ambientPets': 'Ambient pets, not simulated: {count}',
} as const;

export type SceneKey = keyof typeof SCENE_CATALOG_EN;

export const SCENE_CATALOG_ES: Readonly<Record<SceneKey, string>> = {
  'scene.fallbackNote': 'Vista simplificada: esta revisión de red no incluye la geometría de SUMO',
  'scene.roadsUnavailable': 'No se pudo cargar la red vial.',
  'scene.geometryInvalid': 'Los datos de la red no son válidos.',
  'scene.signalsUnavailable':
    'Los estados de los semáforos no están disponibles para esta corrida.',
  'scene.noSignals': 'Esta red no tiene semáforos.',
  'scene.signalsLoading': 'Cargando estados de semáforos',
  'scene.signalChecksum': 'Los datos de semáforos no pasaron la verificación.',
  'scene.signalInvalid': 'Los datos de semáforos no son válidos.',
  'scene.signalSummary':
    'Semáforos: {red} en rojo, {yellow} en amarillo, {green} en verde, {off} apagados, {unknown} sin estado',
  'scene.laneSummary': '{lanes} carriles en {junctions} intersecciones',
  'scene.signalizedSummary': '{count} intersecciones con semáforo',
  'scene.schematicHeads': 'Los semáforos se dibujan en la línea de alto de cada carril controlado.',
  'scene.simulatedNote':
    'Vehículos y semáforos simulados sobre demanda sintética, no tráfico observado.',
  'scene.switchLanes': 'Carriles y marcas',
  'scene.switchArrows': 'Flechas de dirección',
  'scene.switchSignals': 'Semáforos',
  'scene.legendTitle': 'Vehículos',
  'scene.noTransit': 'No hay líneas de transporte en este escenario',
  'scene.transitUndetermined': 'No se pudo determinar las líneas de transporte de esta corrida.',
  'scene.transitNoBus':
    'Este escenario tiene líneas de transporte, pero ningún autobús circuló en la ventana simulada.',
  'scene.transitHint':
    'Agrega una línea de transporte en el editor: elige la herramienta Nueva ruta de autobús.',
  'scene.transitHintLink': 'Abrir el editor',
  'scene.headAppearance.red': 'rojo',
  'scene.headAppearance.yellow': 'amarillo',
  'scene.headAppearance.green': 'verde',
  'scene.headAppearance.off': 'apagado',
  'scene.headAppearance.unknown': 'sin estado',
  'scene.switchesTitle': 'Capas de la escena',
  'scene.layerShown': '{layer}: visible',
  'scene.layerHidden': '{layer}: oculto',
  'scene.legendRow': '{label}: {count}',
  'scene.signalsLayerDescription':
    'Los colores son estados simulados de semáforos sobre demanda sintética, no semáforos observados.',
  'scene.modelsLoading': 'Cargando modelos 3D…',
  'scene.ambientPets': 'Mascotas ambientales, no simuladas: {count}',
};

const LOCAL: Readonly<Record<Locale, Record<string, Record<string, string>>>> = {
  'en-US': { playback: SCENE_CATALOG_EN },
  'es-MX': { playback: SCENE_CATALOG_ES },
};

/** `translate` for a scene key: the shell catalog wins when it has the key, else this file. */
export function translateScene(locale: Locale, key: SceneKey, params?: MessageParams): Translated {
  const shellKey = `playback.${key}` as MessageKey;
  const shell = translate(SHIPPED_CATALOGS[locale], shellKey, params);
  if (shell !== (shellKey as string)) return shell;
  return translate(LOCAL[locale], shellKey, params);
}

export function useSceneT(): (key: SceneKey, params?: MessageParams) => Translated {
  const [locale] = useLocale();
  return useCallback(
    (key: SceneKey, params?: MessageParams) => translateScene(locale, key, params),
    [locale],
  );
}
