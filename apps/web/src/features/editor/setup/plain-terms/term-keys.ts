// Plain_Term table (scenario-setup-ux design "Plain_Term table", R2.1, R2.9). Typed map from a setup
// concept to its catalog key, plus the Technical_Term per locale so a catalog test can prove that no
// Plain_Term silently equals the SUMO word. Technical terms are shown only in Technical_Details.
import type { LocalMessageKey as MessageKey } from '../../i18n/editor-messages';
export const PLAIN_TERM_KEYS = {
  place: 'editor.setup.term.place',
  places: 'editor.setup.term.places',
  internalPlace: 'editor.setup.term.internalPlace',
  surroundingPlace: 'editor.setup.term.surroundingPlace',
  entranceExitRoad: 'editor.setup.term.entranceExitRoad',
  carsEnter: 'editor.setup.term.carsEnter',
  carsLeave: 'editor.setup.term.carsLeave',
  tripsBetweenPlaces: 'editor.setup.term.tripsBetweenPlaces',
  vehiclesPerHour: 'editor.setup.term.vehiclesPerHour',
  vehicleType: 'editor.setup.term.vehicleType',
  timeOfDay: 'editor.setup.term.timeOfDay',
  timeStep: 'editor.setup.term.timeStep',
  buildTraffic: 'editor.setup.term.buildTraffic',
  trafficSetup: 'editor.setup.term.trafficSetup',
  unroutableTrip: 'editor.setup.term.unroutableTrip',
  mapVersion: 'editor.setup.term.mapVersion',
  networkCounts: 'editor.setup.term.networkCounts',
  throughTraffic: 'editor.setup.term.throughTraffic',
  seed: 'editor.setup.term.seed',
} as const satisfies Record<string, MessageKey>;
export type PlainTermId = keyof typeof PLAIN_TERM_KEYS;
/** The original names a Plain_Term must not equal, per locale (Technical_Term column). */
export const TECHNICAL_TERMS: Readonly<
  Record<PlainTermId, Readonly<Record<'en-US' | 'es-MX', readonly string[]>>>
> = {
  place: { 'en-US': ['zone', 'TAZ'], 'es-MX': ['zona', 'TAZ'] },
  places: { 'en-US': ['zones', 'zone set', 'TAZ'], 'es-MX': ['zonas', 'conjunto de zonas', 'TAZ'] },
  internalPlace: { 'en-US': ['internal zone'], 'es-MX': ['zona interna'] },
  surroundingPlace: { 'en-US': ['surrounding zone'], 'es-MX': ['zona circundante'] },
  entranceExitRoad: {
    'en-US': ['gateway edge', 'gateway'],
    'es-MX': ['arista de acceso', 'gateway'],
  },
  carsEnter: { 'en-US': ['source'], 'es-MX': ['origen', 'source'] },
  carsLeave: { 'en-US': ['sink'], 'es-MX': ['destino', 'sink'] },
  tripsBetweenPlaces: { 'en-US': ['OD matrix'], 'es-MX': ['matriz OD'] },
  vehiclesPerHour: { 'en-US': ['vehiclesPerHour'], 'es-MX': ['vehiclesPerHour'] },
  vehicleType: { 'en-US': ['vClass', 'vehicle class'], 'es-MX': ['vClass', 'clase de vehículo'] },
  timeOfDay: { 'en-US': ['time profile'], 'es-MX': ['perfil temporal'] },
  timeStep: { 'en-US': ['time slice', 'slice'], 'es-MX': ['franja temporal', 'slice'] },
  buildTraffic: { 'en-US': ['demand build'], 'es-MX': ['construcción de demanda'] },
  trafficSetup: { 'en-US': ['demand revision'], 'es-MX': ['revisión de demanda'] },
  unroutableTrip: { 'en-US': ['unroutable trip'], 'es-MX': ['viaje no enrutable'] },
  mapVersion: { 'en-US': ['network revision'], 'es-MX': ['revisión de red'] },
  networkCounts: {
    'en-US': ['lanes', 'junctions', 'connections'],
    'es-MX': ['carriles', 'junctions'],
  },
  throughTraffic: { 'en-US': ['through traffic'], 'es-MX': ['tráfico de paso'] },
  seed: { 'en-US': ['seed'], 'es-MX': ['semilla', 'seed'] },
};
