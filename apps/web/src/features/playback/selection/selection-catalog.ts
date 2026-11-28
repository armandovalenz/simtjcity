// Message_Catalog strings of the replay selection (panel, combobox, info card, announcements), held
// HERE in both locales because the shell catalog files belong to `web-shell-agent`. Same mechanism
// as `ui/overlay-catalog.ts`: each key is `playback.<key>` in the shell catalog, the shell wins when
// it has the key. User-facing words: "road segment" / "tramo de calle", "intersection" /
// "intersección", "traffic signal" / "semáforo" (never edge, junction or tls).
import { useCallback } from 'react';
import { useLocale, type MessageKey, type Translated } from '../../../shared';
import { SHIPPED_CATALOGS, translate, type MessageParams } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';

export const SELECTION_CATALOG_EN = {
  'selection.title': 'Selection',
  'selection.kind.edge': 'road segment',
  'selection.kind.junction': 'intersection',
  'selection.kind.signal': 'traffic signal',
  'selection.search.label': 'Find a road segment, intersection or traffic signal',
  'selection.search.hint': 'Type a street name or id. Use the arrow keys, then Enter to select.',
  'selection.search.results': 'Matches',
  'selection.search.none': 'No matches.',
  'selection.search.count': '{count} matches.',
  'selection.search.option': '{label}, {kind}',
  'selection.search.loading': 'The network is still loading.',
  'selection.list.label': 'Selected on the map',
  'selection.list.empty': 'Nothing selected. Click the map or search above. Shift+click adds.',
  'selection.item.show': 'Show details: {label}, {kind}',
  'selection.item.remove': 'Remove {label}, {kind}, from the selection',
  'selection.clear': 'Clear selection',
  'selection.announce.selected': 'Selected {kind}: {label}.',
  'selection.announce.added': 'Added {kind}: {label}. {total} selected.',
  'selection.announce.removed': 'Removed {kind}: {label}. {total} selected.',
  'selection.announce.cleared': 'Selection cleared.',
  'selection.announce.capped': 'Limit reached: at most {max} of each kind can be selected.',
  'selection.card.title.edge': 'Selected road segment',
  'selection.card.title.junction': 'Selected intersection',
  'selection.card.title.signal': 'Selected traffic signal',
  'selection.card.unnamed': 'Unnamed road segment',
  'selection.card.id': 'Id: {id}',
  'selection.card.lanes': 'Lanes: {count}',
  'selection.card.length': 'Length: {meters} m',
  'selection.card.connected': 'Connected road segments ({count})',
  'selection.card.connectedNone': 'No road segments are connected to it in this run’s data.',
  'selection.card.junctionSignal': 'Traffic signal: {id}',
  'selection.card.junctionNoSignal': 'Not controlled by a traffic signal.',
  'selection.card.signalJunctions': 'Controls intersections: {ids}',
  'selection.card.signalLinks': 'Controlled links with a signal head: {count}',
  'selection.card.signalProgram': 'Program and phase count: not in this run’s data.',
  'selection.card.congestion': 'Whole-run congestion: {level} ({value} % mean occupancy)',
  'selection.card.congestionNoData': 'Whole-run congestion: no data for this road segment.',
  'selection.card.congestionUnavailable':
    'Whole-run congestion: this run has no per-road-segment metrics.',
  'selection.card.simulated':
    'Simulated whole-run average over synthetic demand, not observed traffic.',
} as const;

export type SelectionKey = keyof typeof SELECTION_CATALOG_EN;

export const SELECTION_CATALOG_ES: Readonly<Record<SelectionKey, string>> = {
  'selection.title': 'Selección',
  'selection.kind.edge': 'tramo de calle',
  'selection.kind.junction': 'intersección',
  'selection.kind.signal': 'semáforo',
  'selection.search.label': 'Buscar un tramo de calle, intersección o semáforo',
  'selection.search.hint':
    'Escribe el nombre de la calle o un id. Usa las flechas y Enter para seleccionar.',
  'selection.search.results': 'Resultados',
  'selection.search.none': 'Sin resultados.',
  'selection.search.count': '{count} resultados.',
  'selection.search.option': '{label}, {kind}',
  'selection.search.loading': 'La red todavía se está cargando.',
  'selection.list.label': 'Seleccionado en el mapa',
  'selection.list.empty':
    'No hay nada seleccionado. Haz clic en el mapa o busca arriba. Mayús+clic agrega.',
  'selection.item.show': 'Ver detalles: {label}, {kind}',
  'selection.item.remove': 'Quitar {label}, {kind}, de la selección',
  'selection.clear': 'Borrar selección',
  'selection.announce.selected': 'Seleccionado: {kind} {label}.',
  'selection.announce.added': 'Agregado: {kind} {label}. {total} seleccionados.',
  'selection.announce.removed': 'Quitado: {kind} {label}. {total} seleccionados.',
  'selection.announce.cleared': 'Selección borrada.',
  'selection.announce.capped':
    'Límite alcanzado: se pueden seleccionar como máximo {max} de cada tipo.',
  'selection.card.title.edge': 'Tramo de calle seleccionado',
  'selection.card.title.junction': 'Intersección seleccionada',
  'selection.card.title.signal': 'Semáforo seleccionado',
  'selection.card.unnamed': 'Tramo de calle sin nombre',
  'selection.card.id': 'Id: {id}',
  'selection.card.lanes': 'Carriles: {count}',
  'selection.card.length': 'Longitud: {meters} m',
  'selection.card.connected': 'Tramos de calle conectados ({count})',
  'selection.card.connectedNone': 'No hay tramos de calle conectados en los datos de esta corrida.',
  'selection.card.junctionSignal': 'Semáforo: {id}',
  'selection.card.junctionNoSignal': 'No está controlada por un semáforo.',
  'selection.card.signalJunctions': 'Controla las intersecciones: {ids}',
  'selection.card.signalLinks': 'Enlaces controlados con cabeza de semáforo: {count}',
  'selection.card.signalProgram':
    'Programa y número de fases: no están en los datos de esta corrida.',
  'selection.card.congestion':
    'Congestión de toda la corrida: {level} ({value} % de ocupación media)',
  'selection.card.congestionNoData': 'Congestión de toda la corrida: sin datos para este tramo.',
  'selection.card.congestionUnavailable':
    'Congestión de toda la corrida: esta corrida no tiene métricas por tramo.',
  'selection.card.simulated':
    'Promedio simulado de toda la corrida con demanda sintética, no tráfico observado.',
};

const LOCAL: Readonly<Record<Locale, Record<string, Record<string, string>>>> = {
  'en-US': { playback: SELECTION_CATALOG_EN },
  'es-MX': { playback: SELECTION_CATALOG_ES },
};

/** `translate` for a selection key: the shell catalog wins when it has the key, else this file. */
export function translateSelection(
  locale: Locale,
  key: SelectionKey,
  params?: MessageParams,
): Translated {
  const shellKey = `playback.${key}` as MessageKey;
  const shell = translate(SHIPPED_CATALOGS[locale], shellKey, params);
  if (shell !== (shellKey as string)) return shell;
  return translate(LOCAL[locale], shellKey, params);
}

export function useSelectionT(): (key: SelectionKey, params?: MessageParams) => Translated {
  const [locale] = useLocale();
  return useCallback(
    (key: SelectionKey, params?: MessageParams) => translateSelection(locale, key, params),
    [locale],
  );
}
