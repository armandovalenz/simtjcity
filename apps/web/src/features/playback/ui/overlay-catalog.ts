// Message_Catalog strings of the 3D replay overlays (floating panels, player bar, shortcuts card,
// snackbars, selection card), held HERE, in both locales together, because the shell catalog files
// (`src/shared/i18n/*.json`) belong to `web-shell-agent`. Each key below is `playback.<key>` in the
// shell catalog. `translateOverlay` asks the shell catalog first, so once a key lands there it wins
// and this entry is dead; `overlay-catalog.test.ts` lists the keys still missing from the shell for
// that request. Existing shell keys (play, pause, camera.*, focus.*, labels.*) are reused, not copied.
import { useCallback } from 'react';
import { useLocale, type MessageKey, type Translated } from '../../../shared';
import { SHIPPED_CATALOGS, translate, type MessageParams } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';

export const OVERLAY_CATALOG_EN = {
  'ui.frame.label': '3D replay map and controls',
  'ui.panel.hide': 'Hide panel: {panel}',
  'ui.panel.show': 'Show panel: {panel}',
  'ui.analysis.title': 'Analysis and scene',
  'ui.section.map': 'Map',
  'ui.section.activity': 'Activity',
  'ui.camera.pan': 'Pan',
  'ui.camera.orbit': 'Orbit',
  'ui.camera.zoom': 'Zoom and reset',
  'ui.camera.quick': 'Quick actions',
  'ui.chips.label': 'Data labels for this replay',
  'ui.chips.congestionOn': 'Congestion layer on',
  'ui.player.groupMain': 'Playback',
  'ui.player.groupTime': 'Timeline',
  'ui.player.groupSpeed': 'Speed and repeat',
  'ui.player.groupView': 'View',
  'ui.player.restart': 'Restart',
  'ui.player.fullscreenEnter': 'Full screen',
  'ui.player.fullscreenExit': 'Exit full screen',
  'ui.shortcuts.title': 'Shortcuts',
  'ui.shortcuts.move': 'W A S D: move',
  'ui.shortcuts.rotate': 'Q / E: rotate',
  'ui.shortcuts.zoom': '+ / -: zoom',
  'ui.shortcuts.reset': '0: reset view',
  'ui.shortcuts.expand': 'Show all shortcuts',
  'ui.shortcuts.collapse': 'Hide all shortcuts',
  'ui.snack.region': 'Notifications',
  'ui.snack.dismiss': 'Dismiss notification',
  'ui.snack.type.info': 'Information',
  'ui.snack.type.success': 'Done',
  'ui.snack.type.warning': 'Warning',
  'ui.snack.type.error': 'Error',
  'ui.snack.viewReset': 'View reset.',
  'ui.snack.following': 'Following {vehicle} #{id}.',
  'ui.snack.followSwitched': 'Now following {vehicle} #{id}.',
  'ui.snack.followStopped': 'Stopped following.',
  'ui.snack.notSelectable': 'Only cars and motorcycles can be selected.',
  'ui.snack.vehicleBack': '{vehicle} #{id} is back in the scene.',
  'ui.snack.noVehicle': 'No vehicles nearby to follow right now.',
  'ui.snack.focused': 'Showing the most active area.',
  'ui.snack.speed': 'Playback speed set to {speed}x.',
  'ui.snack.fullscreenFailed': 'Full screen could not be started.',
  'ui.snack.loadFailed': 'The 3D replay could not be loaded.',
  'ui.selection.title': 'Selection',
  'ui.selection.wholeRun': 'Whole-run averages, simulated.',
  'ui.selection.dismiss': 'Dismiss selection',
  'ui.selection.follow': 'Follow vehicle',
  'ui.vehicle.region': 'Selected vehicle details',
  'ui.vehicle.title': 'Selected vehicle',
  'ui.vehicle.pill': 'Following',
  'ui.vehicle.row.id': 'ID',
  'ui.vehicle.row.type': 'Type',
  'ui.vehicle.row.speed': 'Speed',
  'ui.vehicle.row.road': 'Nearest road',
  'ui.vehicle.speed': '{mps} m/s ({kmh} km/h)',
  'ui.vehicle.unnamedRoad': 'Unnamed road segment',
  'ui.vehicle.roadId': 'Segment {id}',
  'ui.vehicle.offNetwork': 'Off the mapped network',
  'ui.vehicle.roadUnavailable': 'Road data is not loaded',
  'ui.vehicle.absent': 'Not in the scene at this time',
  'ui.vehicle.simulated': 'Simulated values, not observed.',
  'ui.vehicle.follow': 'Follow vehicle',
  'ui.vehicle.stopFollowing': 'Stop following',
  'ui.vehicle.focus': 'Focus',
  'ui.vehicle.close': 'Close',
  'ui.vehicle.selectedAnnounce': 'Selected {vehicle} #{id}.',
} as const;

export type OverlayKey = keyof typeof OVERLAY_CATALOG_EN;

export const OVERLAY_CATALOG_ES: Readonly<Record<OverlayKey, string>> = {
  'ui.frame.label': 'Mapa y controles de la repetición 3D',
  'ui.panel.hide': 'Ocultar panel: {panel}',
  'ui.panel.show': 'Mostrar panel: {panel}',
  'ui.analysis.title': 'Análisis y escena',
  'ui.section.map': 'Mapa',
  'ui.section.activity': 'Actividad',
  'ui.camera.pan': 'Desplazar',
  'ui.camera.orbit': 'Orbitar',
  'ui.camera.zoom': 'Zoom y restablecer',
  'ui.camera.quick': 'Acciones rápidas',
  'ui.chips.label': 'Etiquetas de datos de esta repetición',
  'ui.chips.congestionOn': 'Capa de congestión activada',
  'ui.player.groupMain': 'Reproducción',
  'ui.player.groupTime': 'Línea de tiempo',
  'ui.player.groupSpeed': 'Velocidad y repetición',
  'ui.player.groupView': 'Vista',
  'ui.player.restart': 'Reiniciar',
  'ui.player.fullscreenEnter': 'Pantalla completa',
  'ui.player.fullscreenExit': 'Salir de pantalla completa',
  'ui.shortcuts.title': 'Atajos',
  'ui.shortcuts.move': 'W A S D: mover',
  'ui.shortcuts.rotate': 'Q / E: rotar',
  'ui.shortcuts.zoom': '+ / -: zoom',
  'ui.shortcuts.reset': '0: restablecer vista',
  'ui.shortcuts.expand': 'Mostrar todos los atajos',
  'ui.shortcuts.collapse': 'Ocultar todos los atajos',
  'ui.snack.region': 'Notificaciones',
  'ui.snack.dismiss': 'Cerrar notificación',
  'ui.snack.type.info': 'Información',
  'ui.snack.type.success': 'Listo',
  'ui.snack.type.warning': 'Advertencia',
  'ui.snack.type.error': 'Error',
  'ui.snack.viewReset': 'Vista restablecida.',
  'ui.snack.following': 'Siguiendo: {vehicle} #{id}.',
  'ui.snack.followSwitched': 'Ahora se sigue: {vehicle} #{id}.',
  'ui.snack.followStopped': 'Se dejó de seguir.',
  'ui.snack.notSelectable': 'Solo se pueden seleccionar autos y motocicletas.',
  'ui.snack.vehicleBack': '{vehicle} #{id} volvió a la escena.',
  'ui.snack.noVehicle': 'No hay vehículos cercanos para seguir en este momento.',
  'ui.snack.focused': 'Mostrando el área más activa.',
  'ui.snack.speed': 'Velocidad de reproducción: {speed}x.',
  'ui.snack.fullscreenFailed': 'No se pudo iniciar la pantalla completa.',
  'ui.snack.loadFailed': 'No se pudo cargar la repetición 3D.',
  'ui.selection.title': 'Selección',
  'ui.selection.wholeRun': 'Promedios de toda la corrida, simulados.',
  'ui.selection.dismiss': 'Cerrar selección',
  'ui.selection.follow': 'Seguir vehículo',
  'ui.vehicle.region': 'Detalles del vehículo seleccionado',
  'ui.vehicle.title': 'Vehículo seleccionado',
  'ui.vehicle.pill': 'Siguiendo',
  'ui.vehicle.row.id': 'ID',
  'ui.vehicle.row.type': 'Tipo',
  'ui.vehicle.row.speed': 'Velocidad',
  'ui.vehicle.row.road': 'Vía más cercana',
  'ui.vehicle.speed': '{mps} m/s ({kmh} km/h)',
  'ui.vehicle.unnamedRoad': 'Tramo de vía sin nombre',
  'ui.vehicle.roadId': 'Tramo {id}',
  'ui.vehicle.offNetwork': 'Fuera de la red mapeada',
  'ui.vehicle.roadUnavailable': 'Los datos de la vía no están cargados',
  'ui.vehicle.absent': 'No está en la escena en este momento',
  'ui.vehicle.simulated': 'Valores simulados, no observados.',
  'ui.vehicle.follow': 'Seguir vehículo',
  'ui.vehicle.stopFollowing': 'Dejar de seguir',
  'ui.vehicle.focus': 'Enfocar',
  'ui.vehicle.close': 'Cerrar',
  'ui.vehicle.selectedAnnounce': 'Seleccionado: {vehicle} #{id}.',
};

const LOCAL: Readonly<Record<Locale, Record<string, Record<string, string>>>> = {
  'en-US': { playback: OVERLAY_CATALOG_EN },
  'es-MX': { playback: OVERLAY_CATALOG_ES },
};

/** `translate` for an overlay key: the shell catalog wins when it has the key, else this file. */
export function translateOverlay(
  locale: Locale,
  key: OverlayKey,
  params?: MessageParams,
): Translated {
  const shellKey = `playback.${key}` as MessageKey;
  const shell = translate(SHIPPED_CATALOGS[locale], shellKey, params);
  if (shell !== (shellKey as string)) return shell;
  return translate(LOCAL[locale], shellKey, params);
}

export function useOverlayT(): (key: OverlayKey, params?: MessageParams) => Translated {
  const [locale] = useLocale();
  return useCallback(
    (key: OverlayKey, params?: MessageParams) => translateOverlay(locale, key, params),
    [locale],
  );
}
