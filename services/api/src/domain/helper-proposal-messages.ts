// The fixed, localized replies of the Helper_API when it refuses to store a proposal
// (Requirement 17 criteria 13, 52, 60, 61). Keys are `HELPER_PROPOSAL_FAILURES`, not error
// codes: the chat reply is HTTP 200 and carries no card. No message claims that a proposal
// exists, and none uses the words edge or junction (glossary: UI copy says "road segment"
// and "intersection"). The text is fixed here, never taken from the model or the request.
import {
  HELPER_PROPOSAL_FAILURES,
  MAX_SIGNAL_CYCLE_SECONDS,
  MIN_SIGNAL_CYCLE_SECONDS,
  type HelperProposalFailure,
  type PlanningLocale,
} from '@simtj/contracts';

/** The message keys: the five failures plus the form that names the affected items. */
export type HelperProposalMessageKey = HelperProposalFailure | 'PROPOSAL_INVALID_WITH_IDS';

export const HELPER_PROPOSAL_MESSAGES: Readonly<
  Record<PlanningLocale, Readonly<Record<HelperProposalMessageKey, string>>>
> = Object.freeze({
  'en-US': Object.freeze({
    PROPOSAL_NOT_ALLOWED:
      'Your role cannot propose or approve changes to a scenario, so no proposal was made. I can still answer questions about the map.',
    PROPOSAL_STALE:
      'The scenario changed after this conversation started, so no proposal was made. Reload the scenario in the editor and ask again.',
    PROPOSAL_INVALID:
      'I could not turn that request into a valid change to the network, so no proposal was made.',
    PROPOSAL_INVALID_WITH_IDS:
      'I could not turn that request into a valid change to the network, so no proposal was made. These items are the problem: {ids}.',
    PROPOSAL_UNAVAILABLE:
      'I could not save a proposal right now, so none was made. Nothing was changed. Please try again in a moment.',
    PROPOSAL_RATE_LIMITED:
      'The daily AI limit is reached, so no proposal was made. I can still answer questions.',
  }),
  'es-MX': Object.freeze({
    PROPOSAL_NOT_ALLOWED:
      'Tu rol no puede proponer ni aprobar cambios en un escenario, por lo que no se hizo ninguna propuesta. Aún puedo responder preguntas sobre el mapa.',
    PROPOSAL_STALE:
      'El escenario cambió después de iniciar esta conversación, por lo que no se hizo ninguna propuesta. Recarga el escenario en el editor y vuelve a pedirlo.',
    PROPOSAL_INVALID:
      'No pude convertir esa solicitud en un cambio válido de la red, por lo que no se hizo ninguna propuesta.',
    PROPOSAL_INVALID_WITH_IDS:
      'No pude convertir esa solicitud en un cambio válido de la red, por lo que no se hizo ninguna propuesta. Estos elementos son el problema: {ids}.',
    PROPOSAL_UNAVAILABLE:
      'No pude guardar una propuesta en este momento, por lo que no se hizo ninguna. No se cambió nada. Inténtalo de nuevo en un momento.',
    PROPOSAL_RATE_LIMITED:
      'Se alcanzó el límite diario de IA, por lo que no se hizo ninguna propuesta. Aún puedo responder preguntas.',
  }),
});

/**
 * One reason a draft was refused, in structured form. `code` is a validator or reference-check
 * issue code; the numbers are computed from the network, never read from issue text.
 */
export interface RefusalReason {
  readonly code: string;
  /** `PHASE` marks an `UNKNOWN_REFERENCE` whose unresolved ID is a signal phase. */
  readonly detail?: 'PHASE';
  readonly ids: readonly string[];
  /** `SIGNAL_CYCLE_OUT_OF_RANGE`: the cycle the draft would produce, and the one before it. */
  readonly resultingCycleSeconds?: number;
  readonly originalCycleSeconds?: number;
}

/** At most this many reasons are listed in a reply. */
export const MAX_NAMED_REASONS = 3;

export type RefusalReasonKey =
  | 'SIGNAL_CYCLE_WITH_ORIGINAL'
  | 'SIGNAL_CYCLE_NO_ORIGINAL'
  | 'SIGNAL_CYCLE_GENERIC'
  | 'UNKNOWN_REFERENCE'
  | 'PHASE_NOT_FOUND'
  | 'NETWORK_REVISION_MISMATCH'
  | 'INVALID_OPERATION_TARGET'
  | 'CONFLICTING_OPERATIONS'
  | 'VALIDATION_ERROR'
  | 'TOPOLOGY_DEAD_END'
  | 'TRANSIT_ROUTE_UNROUTABLE'
  | 'GENERIC'
  | 'AFFECTED_IDS'
  | 'MORE_REASONS';

/**
 * Fixed per-code sentences. Placeholders: `{id}` one intersection, `{ids}` a list,
 * `{seconds}`, `{original}`, `{min}`, `{max}`, `{count}`. Text never comes from the model
 * or from validator messages. UI wording: "road segment" and "intersection".
 */
export const HELPER_REFUSAL_REASON_MESSAGES: Readonly<
  Record<PlanningLocale, Readonly<Record<RefusalReasonKey, string>>>
> = Object.freeze({
  'en-US': Object.freeze({
    SIGNAL_CYCLE_WITH_ORIGINAL:
      'The traffic signal at intersection {id} would have a {seconds}-second cycle (it is {original} seconds now), and the cycle must be between {min} and {max} seconds.',
    SIGNAL_CYCLE_NO_ORIGINAL:
      'The traffic signal at intersection {id} would have a {seconds}-second cycle, and the cycle must be between {min} and {max} seconds.',
    SIGNAL_CYCLE_GENERIC:
      'A traffic signal cycle would fall outside the allowed range of {min} to {max} seconds.',
    UNKNOWN_REFERENCE:
      'Some of the intersections, road segments or bus stops do not exist in this network.',
    PHASE_NOT_FOUND: 'A signal phase does not exist at that intersection.',
    NETWORK_REVISION_MISMATCH:
      'The change was written for a different version of the network than this scenario uses.',
    INVALID_OPERATION_TARGET:
      'The change cannot be applied to some items, for example an intersection without a traffic signal, an intersection that already has one, or a two-way road segment that cannot be reversed.',
    CONFLICTING_OPERATIONS:
      'Some changes target the same item or conflict with each other, so only one change per item is allowed.',
    VALIDATION_ERROR: 'Part of the change is malformed or has a value outside its allowed range.',
    TOPOLOGY_DEAD_END: 'The change would leave a road segment as a dead end.',
    TRANSIT_ROUTE_UNROUTABLE:
      'The change would leave a bus route with no valid path between two of its stops.',
    GENERIC: 'The change failed a check on the network.',
    AFFECTED_IDS: 'Affected items: {ids}.',
    MORE_REASONS: '{count} more problem(s) were also found.',
  }),
  'es-MX': Object.freeze({
    SIGNAL_CYCLE_WITH_ORIGINAL:
      'El semáforo de la intersección {id} tendría un ciclo de {seconds} segundos (ahora es de {original} segundos), y el ciclo debe estar entre {min} y {max} segundos.',
    SIGNAL_CYCLE_NO_ORIGINAL:
      'El semáforo de la intersección {id} tendría un ciclo de {seconds} segundos, y el ciclo debe estar entre {min} y {max} segundos.',
    SIGNAL_CYCLE_GENERIC:
      'El ciclo de un semáforo quedaría fuera del rango permitido de {min} a {max} segundos.',
    UNKNOWN_REFERENCE:
      'Algunas intersecciones, tramos de calle o paradas de autobús no existen en esta red.',
    PHASE_NOT_FOUND: 'Una fase del semáforo no existe en esa intersección.',
    NETWORK_REVISION_MISMATCH:
      'El cambio se escribió para una versión de la red distinta de la que usa este escenario.',
    INVALID_OPERATION_TARGET:
      'El cambio no se puede aplicar a algunos elementos, por ejemplo una intersección sin semáforo, una intersección que ya tiene uno o un tramo de calle de doble sentido que no se puede invertir.',
    CONFLICTING_OPERATIONS:
      'Algunos cambios apuntan al mismo elemento o se contradicen, por lo que solo se permite un cambio por elemento.',
    VALIDATION_ERROR:
      'Una parte del cambio está mal formada o tiene un valor fuera del rango permitido.',
    TOPOLOGY_DEAD_END: 'El cambio dejaría un tramo de calle sin salida.',
    TRANSIT_ROUTE_UNROUTABLE:
      'El cambio dejaría una ruta de autobús sin un camino válido entre dos de sus paradas.',
    GENERIC: 'El cambio no pasó una verificación de la red.',
    AFFECTED_IDS: 'Elementos afectados: {ids}.',
    MORE_REASONS: 'También se encontraron {count} problema(s) más.',
  }),
});

/** At most this many IDs are named, so the reply stays short and bounded. */
export const MAX_NAMED_FEATURE_IDS = 10;
/** Only identifier-shaped text is echoed: a feature ID, never free text. */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:#@+-]{0,63}$/;

const safeIds = (ids: readonly string[]): string[] =>
  [...new Set(ids)].filter((id) => SAFE_ID.test(id));
const fill = (template: string, values: Readonly<Record<string, string | number>>): string =>
  template.replace(/\{([a-z]+)\}/g, (whole, name: string) => String(values[name] ?? whole));

/** Merges reasons that share a code (signal cycles stay one per intersection). */
function mergeReasons(reasons: readonly RefusalReason[]): RefusalReason[] {
  const merged = new Map<string, RefusalReason>();
  for (const reason of reasons) {
    const signal = reason.code === 'SIGNAL_CYCLE_OUT_OF_RANGE';
    const key = signal
      ? `${reason.code}|${reason.ids.join(',')}`
      : `${reason.code}|${reason.detail ?? ''}`;
    const known = merged.get(key);
    merged.set(
      key,
      known === undefined ? reason : { ...known, ids: [...new Set([...known.ids, ...reason.ids])] },
    );
  }
  return [...merged.values()];
}

const MAPPED_CODES = [
  'UNKNOWN_REFERENCE',
  'NETWORK_REVISION_MISMATCH',
  'INVALID_OPERATION_TARGET',
  'CONFLICTING_OPERATIONS',
  'VALIDATION_ERROR',
  'TOPOLOGY_DEAD_END',
  'TRANSIT_ROUTE_UNROUTABLE',
] as const;
const isMappedCode = (code: string): code is (typeof MAPPED_CODES)[number] =>
  (MAPPED_CODES as readonly string[]).includes(code);

function reasonText(locale: PlanningLocale, reason: RefusalReason): string {
  const table = HELPER_REFUSAL_REASON_MESSAGES[locale];
  const ids = safeIds(reason.ids);
  const range = { min: MIN_SIGNAL_CYCLE_SECONDS, max: MAX_SIGNAL_CYCLE_SECONDS };
  if (reason.code === 'SIGNAL_CYCLE_OUT_OF_RANGE') {
    const id = ids[0];
    const seconds = reason.resultingCycleSeconds;
    if (id === undefined || seconds === undefined) return fill(table.SIGNAL_CYCLE_GENERIC, range);
    const original = reason.originalCycleSeconds;
    return original === undefined
      ? fill(table.SIGNAL_CYCLE_NO_ORIGINAL, { ...range, id, seconds })
      : fill(table.SIGNAL_CYCLE_WITH_ORIGINAL, { ...range, id, seconds, original });
  }
  const key: RefusalReasonKey =
    reason.code === 'UNKNOWN_REFERENCE' && reason.detail === 'PHASE'
      ? 'PHASE_NOT_FOUND'
      : isMappedCode(reason.code)
        ? reason.code
        : 'GENERIC';
  const sentence = table[key];
  const named = ids.slice(0, MAX_NAMED_FEATURE_IDS);
  return named.length === 0 || key === 'NETWORK_REVISION_MISMATCH' || key === 'VALIDATION_ERROR'
    ? sentence
    : `${sentence} ${fill(table.AFFECTED_IDS, { ids: named.join(', ') })}`;
}

/** The reply text of a refused proposal in the request locale. */
export function proposalFailureMessage(
  locale: PlanningLocale,
  failure: HelperProposalFailure,
  featureIds: readonly string[] = [],
  reasons: readonly RefusalReason[] = [],
): string {
  const table = HELPER_PROPOSAL_MESSAGES[locale];
  if (failure !== 'PROPOSAL_INVALID') return table[failure];
  if (reasons.length > 0) {
    const groups = mergeReasons(reasons);
    const shown = groups.slice(0, MAX_NAMED_REASONS).map((reason) => reasonText(locale, reason));
    const more = groups.length - shown.length;
    if (more > 0) {
      shown.push(fill(HELPER_REFUSAL_REASON_MESSAGES[locale].MORE_REASONS, { count: more }));
    }
    return [table.PROPOSAL_INVALID, ...shown].join(' ');
  }
  const named = [...new Set(featureIds)].filter((id) => SAFE_ID.test(id));
  if (named.length === 0) return table.PROPOSAL_INVALID;
  return table.PROPOSAL_INVALID_WITH_IDS.replace(
    '{ids}',
    named.slice(0, MAX_NAMED_FEATURE_IDS).join(', '),
  );
}

export { HELPER_PROPOSAL_FAILURES };
