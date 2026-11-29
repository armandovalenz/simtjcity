// The fixed, localized replies of the Helper_API when it refuses to store a proposal
// (Requirement 17 criteria 13, 52, 60, 61). Keys are `HELPER_PROPOSAL_FAILURES`, not error
// codes: the chat reply is HTTP 200 and carries no card. No message claims that a proposal
// exists, and none uses the words edge or junction (glossary: UI copy says "road segment"
// and "intersection"). The text is fixed here, never taken from the model or the request.
import {
  HELPER_PROPOSAL_FAILURES,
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

/** At most this many IDs are named, so the reply stays short and bounded. */
export const MAX_NAMED_FEATURE_IDS = 10;
/** Only identifier-shaped text is echoed: a feature ID, never free text. */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:#@+-]{0,63}$/;

/** The reply text of a refused proposal in the request locale. */
export function proposalFailureMessage(
  locale: PlanningLocale,
  failure: HelperProposalFailure,
  featureIds: readonly string[] = [],
): string {
  const table = HELPER_PROPOSAL_MESSAGES[locale];
  if (failure !== 'PROPOSAL_INVALID') return table[failure];
  const named = [...new Set(featureIds)].filter((id) => SAFE_ID.test(id));
  if (named.length === 0) return table.PROPOSAL_INVALID;
  return table.PROPOSAL_INVALID_WITH_IDS.replace(
    '{ids}',
    named.slice(0, MAX_NAMED_FEATURE_IDS).join(', '),
  );
}

export { HELPER_PROPOSAL_FAILURES };
