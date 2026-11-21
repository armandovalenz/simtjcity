from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import ERROR_CODE_TABLE

from simtj_planning_agent.worker.policy import CATEGORY_CODE, FAILURE_MESSAGE, failure_envelope

_CORRELATION = st.uuids(version=4).map(str)


@given(
    category=st.sampled_from(sorted(CATEGORY_CODE)),
    locale=st.sampled_from(["en-US", "es-MX"]),
    correlation_id=_CORRELATION,
)
def test_property_29_the_failure_message_follows_the_planning_locale(
    category: str, locale: str, correlation_id: str
) -> None:
    """Feature: ai-planning-agent, Property 29: The failure message follows the Planning_Locale

    Validates: Requirements 14.7
    """
    envelope = failure_envelope(category, locale, correlation_id)
    assert envelope.code == CATEGORY_CODE[category]
    assert envelope.retryable is ERROR_CODE_TABLE[envelope.code]["retryable"]
    assert envelope.correlation_id == correlation_id
    expected = {
        "en-US": (
            "The planning assistant did not return a valid proposal. Try again or edit manually."
        ),
        "es-MX": (
            "El asistente de planeación no devolvió una propuesta válida. "
            "Intenta de nuevo o edita manualmente."
        ),
    }[locale]
    assert envelope.message == expected == FAILURE_MESSAGE[locale]
