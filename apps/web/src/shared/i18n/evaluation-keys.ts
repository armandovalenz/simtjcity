// Report_Panel key list of the shell-owned `evaluation` namespace (Requirement 15.21, SC-13).
// Keys are relative to the namespace; dotted keys are single flat keys (`goals.reduce_stops`).
export const EVALUATION_KEYS = [
  'label',
  'inProgress',
  'requestNotAllowed',
  'requestButton',
  'listHeading',
  'noGoal',
  'localeLabel',
  'goalLabel',
  'goals.reduce_travel_time',
  'goals.reduce_waiting_time',
  'goals.reduce_total_delay',
  'goals.increase_throughput',
  'goals.reduce_stops',
  'locales.es-MX',
  'locales.en-US',
  'comparabilityNotesHeading',
  'limitationsHeading',
  'caveatsHeading',
  'recommendationHeading',
  'demandKind',
] as const;

export type EvaluationKey = (typeof EVALUATION_KEYS)[number];
