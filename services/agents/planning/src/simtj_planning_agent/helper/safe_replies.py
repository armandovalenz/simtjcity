"""Safe localized replies of the AI Helper (pure, static).

Shown when the Bedrock Guardrail intervenes or the reply policy blocks a model reply. They
carry no internal detail: no rule name, no filter type, no id, no number.
"""

from collections.abc import Mapping
from typing import Any, Final

SAFE_REPLIES: Final[dict[str, str]] = {
    "en-US": (
        "I can't help with that request. I can explain SUMO terms and the current map setup, "
        "and highlight transit routes. Please rephrase your question."
    ),
    "es-MX": (
        "No puedo ayudar con esa solicitud. Puedo explicar términos de SUMO y la configuración "
        "actual del mapa, y resaltar rutas de transporte. Por favor reformula tu pregunta."
    ),
}


def safe_reply(locale: str) -> str:
    """The safe reply for ``locale``; any unknown locale gets the English one."""
    return SAFE_REPLIES.get(locale, SAFE_REPLIES["en-US"])


UNVERIFIED_NUMBER_REPLIES: Final[dict[str, str]] = {
    "en-US": (
        "I couldn't verify some numbers for this answer, so I left them out. "
        "Try asking about one road segment or intersection at a time."
    ),
    "es-MX": (
        "No pude verificar algunos números de esta respuesta, así que los omití. "
        "Intenta preguntar por un tramo de calle o un cruce a la vez."
    ),
}


def unverified_number_reply(locale: str) -> str:
    """The reply when numbers could not be grounded even after a repair turn."""
    return UNVERIFIED_NUMBER_REPLIES.get(locale, UNVERIFIED_NUMBER_REPLIES["en-US"])


DELEGATION_PENDING_REPLIES: Final[dict[tuple[str, str], str]] = {
    ("planning", "en-US"): (
        "I asked the planning agent to prepare candidate edits. It takes a few minutes. "
        "The card shows its progress and has a cancel button. I can't report a result until it "
        "finishes."
    ),
    ("planning", "es-MX"): (
        "Le pedí al agente de planeación que prepare ediciones candidatas. Tarda unos minutos. "
        "La tarjeta muestra el avance y tiene un botón para cancelar. No puedo informar un "
        "resultado hasta que termine."
    ),
    ("evaluation", "en-US"): (
        "I asked the evaluation agent to review these runs. It takes a few minutes. "
        "The card shows its progress and has a cancel button. I can't report a result until it "
        "finishes."
    ),
    ("evaluation", "es-MX"): (
        "Le pedí al agente de evaluación que revise estas corridas. Tarda unos minutos. "
        "La tarjeta muestra el avance y tiene un botón para cancelar. No puedo informar un "
        "resultado hasta que termine."
    ),
}


def delegation_pending_reply(action: Mapping[str, Any] | None, locale: str) -> str:
    """The reply for a turn whose model text claimed a result before the request ran.

    ``action`` is the recorded delegation (``None`` when the turn only claimed Spín ran
    something itself: the text then says nothing was started).
    """
    if action is None:
        return safe_reply(locale)
    target = "planning" if action["type"] == "delegateToPlanning" else "evaluation"
    key = (target, locale if locale in ("en-US", "es-MX") else "en-US")
    return DELEGATION_PENDING_REPLIES[key]
