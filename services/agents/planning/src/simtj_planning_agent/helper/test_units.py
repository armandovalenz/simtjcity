"""AI Helper pure units: config, sanitizer, glossary, citations, reply guard, entrypoint."""

import pytest

from simtj_planning_agent.helper.citations import MAX_CITATIONS, CitationLedger
from simtj_planning_agent.helper.config import (
    CONFIG_ERROR_CODE,
    GuardrailConfigError,
    HelperConfig,
    HelperConfigError,
    default_model_id,
)
from simtj_planning_agent.helper.glossary import GLOSSARY, known_terms, lookup_term
from simtj_planning_agent.helper.reply_guard import (
    MAX_REPLY_CHARS,
    clip_reply,
    disallowed_numbers,
)
from simtj_planning_agent.helper.sanitize import sanitize_text

ENV = {
    "AWS_REGION": "us-west-2",
    "HELPER_MEMORY_ID": "mem-1",
    "SIMTJ_ENV_NAME": "dev",
    "HELPER_GUARDRAIL_ID": "abc123def456",
    "HELPER_GUARDRAIL_VERSION": "3",
}
NO_GUARDRAIL = {k: v for k, v in ENV.items() if not k.startswith("HELPER_GUARDRAIL")}


# --------------------------------------------------------------------- config


def test_default_model_comes_from_the_defaults_file_and_the_env_overrides_it() -> None:
    assert HelperConfig.from_env(ENV).model_id == default_model_id()
    assert default_model_id() == "us.anthropic.claude-haiku-5-5"
    assert (
        HelperConfig.from_env({**ENV, "HELPER_MODEL_ID": "other-model"}).model_id == "other-model"
    )


def test_inference_profile_arn_wins_over_model_id() -> None:
    arn = "arn:aws:bedrock:us-west-2:111122223333:application-inference-profile/abc"
    config = HelperConfig.from_env(
        {**ENV, "HELPER_MODEL_ID": "m", "HELPER_INFERENCE_PROFILE_ARN": arn}
    )
    assert config.model_id == arn


@pytest.mark.parametrize("missing", ["AWS_REGION", "HELPER_MEMORY_ID", "SIMTJ_ENV_NAME"])
def test_a_missing_required_variable_names_the_variable(missing: str) -> None:
    env = {k: v for k, v in ENV.items() if k != missing}
    with pytest.raises(HelperConfigError, match=missing):
        HelperConfig.from_env(env)


def test_region_has_no_default() -> None:
    with pytest.raises(HelperConfigError):
        HelperConfig.from_env({**ENV, "AWS_REGION": " "})


@pytest.mark.parametrize("value", ["0", "-1", "abc", "5000"])
def test_bad_max_output_tokens_is_rejected(value: str) -> None:
    with pytest.raises(HelperConfigError):
        HelperConfig.from_env({**ENV, "HELPER_MAX_OUTPUT_TOKENS": value})


def test_guardrail_is_required_and_fails_closed_with_a_stable_code() -> None:
    with pytest.raises(GuardrailConfigError) as raised:
        HelperConfig.from_env(NO_GUARDRAIL)
    assert raised.value.code == CONFIG_ERROR_CODE == "CONFIG"
    assert "HELPER_GUARDRAIL_ID" in str(raised.value)
    # No environment variable switches the check off; only the explicit test argument does.
    with pytest.raises(GuardrailConfigError):
        HelperConfig.from_env({**NO_GUARDRAIL, "SIMTJ_ENV_NAME": "test"})
    assert HelperConfig.from_env(NO_GUARDRAIL, allow_missing_guardrail=True).guardrail_id is None


@pytest.mark.parametrize(
    "extra",
    [
        {"HELPER_GUARDRAIL_ID": "abc123def456"},
        {"HELPER_GUARDRAIL_VERSION": "1"},
        {"HELPER_GUARDRAIL_ID": "Bad Id!", "HELPER_GUARDRAIL_VERSION": "1"},
        {"HELPER_GUARDRAIL_ID": "abc", "HELPER_GUARDRAIL_VERSION": "0"},
        {"HELPER_GUARDRAIL_ID": "abc", "HELPER_GUARDRAIL_VERSION": "latest"},
    ],
)
def test_a_partial_or_malformed_guardrail_is_rejected_without_echoing_values(
    extra: dict[str, str],
) -> None:
    with pytest.raises(GuardrailConfigError) as raised:
        HelperConfig.from_env({**NO_GUARDRAIL, **extra}, allow_missing_guardrail=True)
    for value in extra.values():
        assert value not in str(raised.value) or value in ("HELPER_GUARDRAIL_ID",)


def test_model_kwargs_carry_the_guardrail_with_trace_enabled() -> None:
    kwargs = HelperConfig.from_env(ENV).bedrock_model_kwargs()
    assert kwargs["guardrail_id"] == "abc123def456"
    assert kwargs["guardrail_version"] == "3"
    assert kwargs["guardrail_trace"] == "enabled"
    assert kwargs["model_id"] == default_model_id()
    assert (
        "guardrail_id"
        not in HelperConfig.from_env(
            NO_GUARDRAIL, allow_missing_guardrail=True
        ).bedrock_model_kwargs()
    )


def test_model_kwargs_are_options_the_strands_bedrock_model_supports() -> None:
    """Checks the keys against the installed Strands config (no client, no credentials)."""
    import inspect

    from strands.models import BedrockModel

    kwargs = HelperConfig.from_env(ENV).bedrock_model_kwargs()
    accepted = set(BedrockModel.BedrockConfig.__annotations__) | set(
        inspect.signature(BedrockModel.__init__).parameters
    )
    assert set(kwargs) <= accepted


# --------------------------------------------------------------------- sanitizer


@pytest.mark.parametrize(
    "secret",
    [
        "ana.perez@example.com",
        "eyJ" + "hbGciOiJIUzI1NiJ9." + "eyJ" + "zdWIiOiJ4In0." + "c2lnbmF0dXJl",
        "Bearer abcdefghijklmnop",
        "AKIA" + "ABCDEFGHIJKLMNOP",
        "password: hunter2",
        "664 123 4567",
        "4111 1111 1111 1111",
        "a" * 40,
    ],
)
def test_sanitizer_redacts_sensitive_spans(secret: str) -> None:
    assert secret not in sanitize_text(f"please note {secret} thanks")


def test_sanitizer_keeps_network_ids_and_plain_text() -> None:
    text = "edge -1018404816 and junction 9393312#0 in net-fixture-zona-rio-v1"
    assert sanitize_text(text) == text


def test_sanitizer_is_privacy_first_for_long_bare_digit_runs() -> None:
    """A 10+ digit run could be a phone or card number, so it goes (OSM ids are not memory)."""
    assert "14073401563" not in sanitize_text("junction 14073401563")


def test_sanitizer_drops_retrieved_memory_blocks() -> None:
    assert sanitize_text("<user_context>old</user_context>question") == "question"


# --------------------------------------------------------------------- glossary


def test_glossary_has_both_locales_for_every_term() -> None:
    assert all({"en-US", "es-MX"} <= set(entry) for entry in GLOSSARY.values())


def test_glossary_lookup_handles_aliases_and_unknown_terms() -> None:
    assert lookup_term("Road Segment", "en-US") == {
        "term": "edge",
        "definition": GLOSSARY["edge"]["en-US"],
    }
    assert lookup_term("semáforo", "es-MX") is not None
    assert lookup_term("flux capacitor", "en-US") is None
    assert "edge" in known_terms()


# --------------------------------------------------------------------- citations


def test_citations_dedupe_and_cap_and_never_use_memory() -> None:
    ledger = CitationLedger()
    assert ledger.cite_edge("e1", "net-a") and ledger.cite_edge("e1", "net-a")
    assert len(ledger.citations) == 1
    for i in range(MAX_CITATIONS):
        ledger.cite_junction(f"j{i}", "net-a")
    assert len(ledger.citations) == MAX_CITATIONS and ledger.capacity == 0
    assert not ledger.cite_route("r1", "net-a")
    with pytest.raises(ValueError):
        ledger.cite_edge("e2", "net-a", source="MEMORY")


def test_ui_actions_only_after_a_highlight() -> None:
    ledger = CitationLedger()
    assert ledger.ui_actions() == []
    ledger.highlight(["r1", "r1", "r2"])
    assert ledger.ui_actions() == [{"type": "highlightTransitRoutes", "routeIds": ["r1", "r2"]}]


# --------------------------------------------------------------------- reply guard


def test_reply_guard_ignores_list_markers_and_accepts_grounded_numbers() -> None:
    from decimal import Decimal

    assert disallowed_numbers("1. First\n2. Second, 90 s", {Decimal(90)}) == []
    assert disallowed_numbers("about 12", {Decimal(90)}) == [Decimal(12)]


def test_clip_reply_respects_the_contract_limit() -> None:
    assert len(clip_reply("word " * 3000)) <= MAX_REPLY_CHARS
    assert clip_reply("short") == "short"


@pytest.mark.parametrize("bad_id", ["", "route 1", "ruta/1", "línea-7", "x" * 129])
def test_an_id_the_contract_would_reject_is_not_cited(bad_id: str) -> None:
    """``SumoIdSchema`` is printable ASCII without ``/``; a catalog id outside it must not
    reach a citation, or the whole reply is rejected by the API."""
    ledger = CitationLedger()
    assert ledger.cite_route(bad_id, "net-a") is False
    assert ledger.cite_edge(bad_id, "net-a") is False
    assert ledger.cite_junction(bad_id, "net-a") is False
    assert ledger.citations == []
