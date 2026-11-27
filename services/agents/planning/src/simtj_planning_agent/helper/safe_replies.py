"""Safe localized replies of the AI Helper (pure, static).

Shown when the Bedrock Guardrail intervenes or the reply policy blocks a model reply. They
carry no internal detail: no rule name, no filter type, no id, no number.
"""

from typing import Final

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
