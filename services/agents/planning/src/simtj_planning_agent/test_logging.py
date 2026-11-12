"""Unit tests for ``logging.py`` (Requirements 7.1, 7.2)."""

import json
import logging

import pytest

from simtj_planning_agent import logging as plog


@pytest.fixture(autouse=True)
def _strict() -> None:
    plog.set_strict(True)


def test_allowed_fields_are_written_as_one_json_line(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO, logger="simtj.planning")
    plog.log_event(
        "planning.request.completed",
        requestId="req-abc",
        toolCallCounts={"get_network_summary": 2},
        attempts=1,
    )
    line = json.loads(caplog.records[-1].getMessage())
    assert line == {
        "event": "planning.request.completed",
        "requestId": "req-abc",
        "toolCallCounts": {"get_network_summary": 2},
        "attempts": 1,
    }


def test_unknown_field_is_rejected() -> None:
    with pytest.raises(plog.UnknownLogField):
        plog.log_event("x", note="hello")  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("requestId", "Please reduce the delay on the main street"),
        ("projectId", "ana@example.com"),
        ("status", "the model said something long"),
        ("correlationId", "not-a-uuid"),
        ("attempts", "1"),
        ("toolCallCounts", {"a": "1"}),
    ],
)
def test_free_text_value_is_rejected(name: str, value: object) -> None:
    with pytest.raises(plog.UnknownLogField):
        plog.log_event("x", **{name: value})  # type: ignore[arg-type]


def test_production_mode_drops_instead_of_raising(caplog: pytest.LogCaptureFixture) -> None:
    plog.set_strict(False)
    caplog.set_level(logging.INFO, logger="simtj.planning")
    plog.log_event("x", note="secret", attempts=2)  # type: ignore[arg-type]
    assert json.loads(caplog.records[-1].getMessage()) == {"attempts": 2, "event": "x"}


def test_third_party_loggers_are_at_warning() -> None:
    plog.configure_third_party_loggers()
    for name in ("botocore", "httpx"):
        assert logging.getLogger(name).level == logging.WARNING
    # strands logs a model-chosen tool name at WARNING (7.2), so it is held at ERROR.
    assert logging.getLogger("strands").level == logging.ERROR
