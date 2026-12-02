// The fixed, localized replies of the Helper_API when it does not start a delegation
// (spin-agent-delegation). Keys are `HELPER_DELEGATION_FAILURES`, not error codes: the chat
// reply is HTTP 200 and carries no Delegation card. No message claims that a request
// exists, and none uses the words edge or junction (glossary: UI copy says "road segment"
// and "intersection"). The text is fixed here, never taken from the model or the request.
import { type HelperDelegationFailure, type PlanningLocale } from '@simtj/contracts';

export const HELPER_DELEGATION_MESSAGES: Readonly<
  Record<PlanningLocale, Readonly<Record<HelperDelegationFailure, string>>>
> = Object.freeze({
  'en-US': Object.freeze({
    DELEGATION_NOT_ALLOWED:
      'Your role cannot start that request, so nothing was started. I can still answer questions about the map and your scenario.',
    DELEGATION_INVALID:
      'I could not start that request because its inputs are not valid for this project, so nothing was started. Check the scenario version or the runs and ask again.',
    DELEGATION_STAGE_INVALID:
      'That request does not fit where this scenario is right now, so nothing was started. A run may still be in progress, results may be missing, or a report may already exist. Check the runs and ask again.',
    DELEGATION_UNRESOLVED_TARGET:
      'I could not match a road segment or intersection in that request to this network, so nothing was started.',
    DELEGATION_RATE_LIMITED:
      'The daily AI limit is reached, so nothing was started. I can still answer questions.',
    DELEGATION_UNAVAILABLE:
      'I could not start that request right now, so nothing was started. Please try again in a moment.',
  }),
  'es-MX': Object.freeze({
    DELEGATION_NOT_ALLOWED:
      'Tu rol no puede iniciar esa solicitud, por lo que no se inició nada. Aún puedo responder preguntas sobre el mapa y tu escenario.',
    DELEGATION_INVALID:
      'No pude iniciar esa solicitud porque sus datos no son válidos para este proyecto, por lo que no se inició nada. Revisa la versión del escenario o las corridas y vuelve a pedirlo.',
    DELEGATION_STAGE_INVALID:
      'Esa solicitud no corresponde a la etapa actual de este escenario, por lo que no se inició nada. Puede haber una corrida en curso, faltar resultados o existir ya un informe. Revisa las corridas y vuelve a pedirlo.',
    DELEGATION_UNRESOLVED_TARGET:
      'No pude relacionar un tramo de calle o una intersección de esa solicitud con esta red, por lo que no se inició nada.',
    DELEGATION_RATE_LIMITED:
      'Se alcanzó el límite diario de IA, por lo que no se inició nada. Aún puedo responder preguntas.',
    DELEGATION_UNAVAILABLE:
      'No pude iniciar esa solicitud en este momento, por lo que no se inició nada. Inténtalo de nuevo en un momento.',
  }),
});

export function delegationFailureMessage(
  locale: PlanningLocale,
  failure: HelperDelegationFailure,
): string {
  return HELPER_DELEGATION_MESSAGES[locale][failure];
}
