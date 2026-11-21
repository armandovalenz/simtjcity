// PENDING catalog values for the camera, focus and pedestrian copy (Requirements 21 to 23, task 43.1).
//
// The Message_Catalog files belong to `web-shell-agent` (X-14, a serialized shell PR), so this
// feature cannot add `playback.camera.*`, `playback.focus.*` or `playback.pedestrians.*` to
// `en-US.json` and `es-MX.json`. Until that PR merges, `usePlaybackT` (below) reads the shell
// catalog FIRST and falls back to the values in this file only for a key the shell lacks. The
// values are the quoted strings of Requirements 21 to 23; the `es-MX` values are drafts that need
// review by a fluent speaker. Once every key is in the shell catalog this file is dead weight:
// delete it and replace `usePlaybackT` with `useT`. `catalog.test.ts` lists each key still
// missing from the shell catalog, and fails when `PLAYBACK_REQUIRE_SHELL_CATALOG=1`.
import { useCallback } from 'react';
import { useLocale, useT, type MessageKey, type Translated } from '../../shared';
import type { Locale } from '../../shared';

const EN = {
  'camera.group': 'Camera',
  'camera.keyHelp':
    'Camera keys: W, A, S, D pan. Q and E rotate. R and F tilt. Plus and minus zoom. 0 resets the view. V follows or stops following. G shows the busiest area. Escape stops following. Pointer: drag to orbit, right-button or Shift-drag to pan, scroll to zoom, double-click to center.',
  'camera.sceneName': '3D replay scene',
  'camera.panUp': 'Pan up',
  'camera.panDown': 'Pan down',
  'camera.panLeft': 'Pan left',
  'camera.panRight': 'Pan right',
  'camera.rotateLeft': 'Rotate left',
  'camera.rotateRight': 'Rotate right',
  'camera.tiltUp': 'Tilt up',
  'camera.tiltDown': 'Tilt down',
  'camera.zoomIn': 'Zoom in',
  'camera.zoomOut': 'Zoom out',
  'camera.reset': 'Reset view',
  'camera.reduceMotion': 'Reduce camera motion',
  'camera.reduceMotionSystem': 'Your system asks for reduced motion.',
  'camera.presets.group': 'Camera presets',
  'camera.presets.overview': 'Overview',
  'camera.presets.streetLevel': 'Street level',
  'camera.presets.topDown': 'Top-down',
  'camera.presets.follow': 'Follow',
  'camera.presets.noVehicle': 'No vehicle to follow at this simulation time.',
  'camera.summary.mode.free': 'Camera: free',
  'camera.summary.mode.follow': 'Camera: following {vehicle}, {speed} m/s',
  'camera.summary.mode.focus': 'Camera: showing {target}',
  'announce.camera.followStarted': 'Following {vehicle}.',
  'announce.camera.followStopped': 'Stopped following.',
  'announce.camera.targetLost': 'The followed vehicle left the scene.',
  'announce.camera.focused': 'Showing {target}.',
  'announce.camera.reset': 'View reset.',
  'announce.camera.preset': 'Camera view: {preset}.',
  'focus.followNearest': 'Follow nearest vehicle',
  'focus.stopFollowing': 'Stop following',
  'focus.resumeFollow': 'Resume follow',
  'focus.showBusiest': 'Show busiest area',
  'focus.reason.cluster': 'Most stopped vehicles at this simulation time, simulated',
  'focus.reason.slowest': 'Slowest average speed, simulated',
  'focus.reason.busiest': 'Highest occupancy, simulated',
  'focus.scope.wholeRun': 'Whole-run average, synthetic demand',
  'focus.scope.atTime': 'At this simulation time',
  'focus.noEdgeMetrics': 'Per-road-segment metrics are not available for this run.',
  'focus.near': 'Near road segment {name}',
  'focus.value': '{value} {unit}',
  'focus.provenance': 'Run {runId}, network revision {networkRevisionId}',
  'focus.unit.percent': '%',
  'focus.unit.metersPerSecond': 'm/s',
  'focus.unit.vehicles': 'stopped vehicles',
  'pedestrians.toggle': 'Ambient pedestrians (decorative)',
  'pedestrians.label': 'Ambient pedestrians, not simulated',
  'pedestrians.summary': 'Ambient pedestrians, not simulated: {count}',
  'pedestrians.unavailable': 'Ambient pedestrians are not available for this run.',
  'pedestrians.autoOff': 'Ambient pedestrians turned off to keep playback smooth.',
  'pedestrians.note.approximate': 'Sidewalk positions are approximate.',
  'pedestrians.note.noSidewalks':
    'No sidewalk data for this network revision. Figures follow road centerlines, so positions are approximate.',
  'pedestrians.note.sidewalksFailed':
    'Sidewalk data could not be loaded. Figures follow road centerlines, so positions are approximate.',
  'announce.pedestrians.on': 'Ambient pedestrians on, decorative and not simulated.',
  'announce.pedestrians.off': 'Ambient pedestrians off.',
} as const;

export type PendingKey = keyof typeof EN;

// es-MX drafts: need fluent-speaker review (X-14).
const ES: Record<PendingKey, string> = {
  'camera.group': 'Cámara',
  'camera.keyHelp':
    'Teclas de cámara: W, A, S, D desplazan. Q y E giran. R y F inclinan. Más y menos acercan o alejan. 0 restablece la vista. V sigue o deja de seguir. G muestra el área más activa. Escape deja de seguir. Puntero: arrastre para orbitar, botón derecho o Mayús y arrastre para desplazar, rueda para acercar, doble clic para centrar.',
  'camera.sceneName': 'Escena de reproducción 3D',
  'camera.panUp': 'Desplazar arriba',
  'camera.panDown': 'Desplazar abajo',
  'camera.panLeft': 'Desplazar a la izquierda',
  'camera.panRight': 'Desplazar a la derecha',
  'camera.rotateLeft': 'Girar a la izquierda',
  'camera.rotateRight': 'Girar a la derecha',
  'camera.tiltUp': 'Inclinar hacia arriba',
  'camera.tiltDown': 'Inclinar hacia abajo',
  'camera.zoomIn': 'Acercar',
  'camera.zoomOut': 'Alejar',
  'camera.reset': 'Restablecer vista',
  'camera.reduceMotion': 'Reducir el movimiento de la cámara',
  'camera.reduceMotionSystem': 'Tu sistema pide reducir el movimiento.',
  'camera.presets.group': 'Vistas de cámara',
  'camera.presets.overview': 'Panorámica',
  'camera.presets.streetLevel': 'A nivel de calle',
  'camera.presets.topDown': 'Vista cenital',
  'camera.presets.follow': 'Seguir',
  'camera.presets.noVehicle': 'No hay un vehículo para seguir en este momento de la simulación.',
  'camera.summary.mode.free': 'Cámara: libre',
  'camera.summary.mode.follow': 'Cámara: siguiendo a {vehicle}, {speed} m/s',
  'camera.summary.mode.focus': 'Cámara: mostrando {target}',
  'announce.camera.followStarted': 'Siguiendo a {vehicle}.',
  'announce.camera.followStopped': 'Se dejó de seguir.',
  'announce.camera.targetLost': 'El vehículo seguido salió de la escena.',
  'announce.camera.focused': 'Mostrando {target}.',
  'announce.camera.reset': 'Vista restablecida.',
  'announce.camera.preset': 'Vista de cámara: {preset}.',
  'focus.followNearest': 'Seguir al vehículo más cercano',
  'focus.stopFollowing': 'Dejar de seguir',
  'focus.resumeFollow': 'Reanudar seguimiento',
  'focus.showBusiest': 'Mostrar el área más activa',
  'focus.reason.cluster': 'Más vehículos detenidos en este momento de la simulación, simulado',
  'focus.reason.slowest': 'Velocidad promedio más baja, simulada',
  'focus.reason.busiest': 'Mayor ocupación, simulada',
  'focus.scope.wholeRun': 'Promedio de toda la corrida, demanda sintética',
  'focus.scope.atTime': 'En este momento de la simulación',
  'focus.noEdgeMetrics': 'Las métricas por tramo de calle no están disponibles para esta corrida.',
  'focus.near': 'Cerca del tramo de calle {name}',
  'focus.value': '{value} {unit}',
  'focus.provenance': 'Corrida {runId}, revisión de red {networkRevisionId}',
  'focus.unit.percent': '%',
  'focus.unit.metersPerSecond': 'm/s',
  'focus.unit.vehicles': 'vehículos detenidos',
  'pedestrians.toggle': 'Peatones ambientales (decorativos)',
  'pedestrians.label': 'Peatones ambientales, no simulados',
  'pedestrians.summary': 'Peatones ambientales, no simulados: {count}',
  'pedestrians.unavailable': 'Los peatones ambientales no están disponibles para esta corrida.',
  'pedestrians.autoOff':
    'Se apagaron los peatones ambientales para mantener fluida la reproducción.',
  'pedestrians.note.approximate': 'Las posiciones de las banquetas son aproximadas.',
  'pedestrians.note.noSidewalks':
    'No hay datos de banquetas para esta revisión de red. Las figuras siguen el eje de las calles, por lo que las posiciones son aproximadas.',
  'pedestrians.note.sidewalksFailed':
    'No se pudieron cargar los datos de banquetas. Las figuras siguen el eje de las calles, por lo que las posiciones son aproximadas.',
  'announce.pedestrians.on': 'Peatones ambientales activados, decorativos y no simulados.',
  'announce.pedestrians.off': 'Peatones ambientales desactivados.',
};

export const PENDING_CATALOG: Readonly<Record<Locale, Readonly<Record<PendingKey, string>>>> = {
  'en-US': EN,
  'es-MX': ES,
};

export type PlaybackKey = PendingKey;

function fill(value: string, params: Readonly<Record<string, string>> | undefined): string {
  return value.replace(/\{(\w+)\}/g, (whole, name: string) => params?.[name] ?? whole);
}

/**
 * `t` for the camera, focus and pedestrian keys: the shell catalog first, the pending value
 * only for a key the shell lacks. Returns `Translated` so `announce()` accepts it.
 */
export function usePlaybackT(): (
  key: PendingKey,
  params?: Readonly<Record<string, string>>,
) => Translated {
  const t = useT();
  const [locale] = useLocale();
  return useCallback(
    (key, params) => {
      const full = `playback.${key}`;
      const shell = t(full as MessageKey, params);
      if (shell !== full) return shell;
      return fill(PENDING_CATALOG[locale][key], params) as Translated;
    },
    [t, locale],
  );
}
