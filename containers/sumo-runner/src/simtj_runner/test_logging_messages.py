"""Exit codes, runner messages, safe errors and the closed-field logger (tasks 4.1 to 4.6).

Property 34 (Python half) and the runner side of Property 13/18 examples. Property 18 and 13
themselves run in TypeScript (``mapExitCode``, ``toSafeEnvelope``).
"""

from __future__ import annotations

import io
import json
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts._generated.constants import ERROR_CODE_TABLE, MAX_MESSAGE_LENGTH

from simtj_runner.errors import RunnerFailure, validation_failure
from simtj_runner.exit_codes import (
    CATEGORY_BY_EXIT,
    DEFAULT_CODE_BY_EXIT,
    RunnerExit,
    failure_category,
)
from simtj_runner.logging import ALLOWED_FIELDS, JsonLogger, tool_stderr_tail
from simtj_runner.messages import (
    TEMPLATES,
    MessageError,
    render_message,
    sanitize_failure_message,
)

# --- exit codes --------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("code", "category"),
    [
        (0, None),
        (2, "INPUT_MISSING"),
        (3, "VALIDATION_FAILED"),
        (4, "SUMO_ERROR"),
        (5, "TIMEOUT"),
        (6, "INFRASTRUCTURE_ERROR"),
        (None, "INFRASTRUCTURE_ERROR"),
        (1, "SUMO_ERROR"),
        (143, "SUMO_ERROR"),
        (137, "SUMO_ERROR"),
        (-9, "SUMO_ERROR"),
    ],
)
def test_failure_category_matches_the_finalizer_table(
    code: int | None, category: str | None
) -> None:
    assert failure_category(code) == category


def test_default_codes_are_codes_of_the_error_table() -> None:
    assert set(DEFAULT_CODE_BY_EXIT) == set(CATEGORY_BY_EXIT)
    assert all(code in ERROR_CODE_TABLE for code in DEFAULT_CODE_BY_EXIT.values())
    assert DEFAULT_CODE_BY_EXIT[RunnerExit.TIMEOUT] == "SERVICE_UNAVAILABLE"
    assert DEFAULT_CODE_BY_EXIT[RunnerExit.VALIDATION_FAILED] == "VALIDATION_ERROR"


# --- messages ----------------------------------------------------------------------------


def test_transit_unroutable_templates() -> None:
    assert (
        render_message(
            "TRANSIT_UNROUTABLE", routeId="bus-1", opId="op-3", fromStopId="A", toStopId="B"
        )
        == "Transit route bus-1 (operation op-3) has no bus path between stops A and B."
    )
    assert (
        render_message(
            "TRANSIT_UNROUTABLE/BASE", routeId="osm-route-9", fromStopId="A", toStopId="B"
        )
        == "Transit route osm-route-9 has no bus path between stops A and B."
    )


def test_base_route_templates() -> None:
    assert render_message("BASE_ROUTE_INVALID", routeId="osm-route-1", index=4) == (
        "Base transit route osm-route-1 at entry 4 is invalid."
    )
    assert render_message("BASE_ROUTE_INVALID/NO_ID", index=0) == (
        "Base transit route entry 0 is invalid."
    )
    assert render_message("BASE_ROUTE_DUPLICATE", routeId="osm-route-1", index=7) == (
        "Base transit route osm-route-1 appears twice (entry 7)."
    )


@pytest.mark.parametrize(
    ("template", "values"),
    [
        ("BASE_ROUTE_INVALID", {"routeId": "/etc/passwd", "index": 1}),  # a path
        ("BASE_ROUTE_INVALID", {"routeId": "a b", "index": 1}),  # not a SumoId
        ("BASE_ROUTE_INVALID", {"routeId": "x" * 129, "index": 1}),
        ("BASE_ROUTE_INVALID", {"routeId": "ok", "index": -1}),
        ("BASE_ROUTE_INVALID", {"routeId": "ok", "index": True}),
        ("BASE_ROUTE_INVALID", {"routeId": "ok", "index": "3"}),
        ("BASE_ROUTE_INVALID", {"routeId": "ok"}),  # missing placeholder
        ("BASE_ROUTE_INVALID", {"routeId": "ok", "index": 1, "extra": 1}),
        (
            "TRANSIT_UNROUTABLE",
            {"routeId": "r", "opId": "OP-1", "fromStopId": "a", "toStopId": "b"},
        ),
        ("NO_SUCH_TEMPLATE", {}),
    ],
)
def test_a_bad_placeholder_is_refused_and_never_echoed(
    template: str, values: dict[str, Any]
) -> None:
    with pytest.raises(MessageError) as raised:
        render_message(template, **values)
    for value in values.values():
        if isinstance(value, str) and len(value) > 3:
            assert value not in str(raised.value)


def test_every_template_renders_with_its_own_placeholders() -> None:
    import re

    sample = {
        "routeId": "r1", "fromStopId": "a", "toStopId": "b", "stopId": "s", "edgeId": "e",
        "junctionId": "j", "vtypeId": "v", "vehicleId": "x", "phaseId": "0", "opId": "op-1",
        "otherOpId": "op-2", "index": 1, "requested": 10, "routed": 7, "unroutable": 3,
    }  # fmt: skip
    for key, template in TEMPLATES.items():
        names = set(re.findall(r"\{([A-Za-z]+)\}", template))
        text = render_message(key, **{n: sample[n] for n in names})
        assert 0 < len(text) <= MAX_MESSAGE_LENGTH
        assert "{" not in text


def test_runner_failure_carries_exit_code_detail_and_message() -> None:
    failure = validation_failure("BASE_ROUTE_DUPLICATE", routeId="osm-route-5", index=3)
    assert isinstance(failure, RunnerFailure)
    assert failure.exit_code is RunnerExit.VALIDATION_FAILED
    assert failure.detail_code == "BASE_ROUTE_DUPLICATE"
    assert failure.code == "VALIDATION_ERROR"
    assert failure.route_id == "osm-route-5" and failure.entry_index == 3
    assert str(failure) == "BASE_ROUTE_DUPLICATE"


def test_runner_failure_rejects_a_path_as_placeholder() -> None:
    with pytest.raises(MessageError):
        validation_failure("STOP_UNPLACEABLE", stopId="/tmp/secret")


# --- sanitizeFailureMessage (Python twin) --------------------------------------------------


@pytest.mark.parametrize(
    "leak",
    [
        "    at Object.<anonymous> (/var/task/index.js:10:5)",
        'File "/opt/simtj/run.py", line 12, in main',
        "failed reading /home/user/data/file.xml",
        "arn:aws:s3:::simtj-dev-artifacts-123456789012",
        "account 123456789012",
        "bucket simtj-prod-artifacts",
        "https://bucket.s3.amazonaws.com/key?X-Amz-Signature=abc",
        "token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc",
    ],
)
def test_sanitize_removes_leaking_lines(leak: str) -> None:
    assert sanitize_failure_message(f"kept text\n{leak}\nmore text") == "kept text more text"


def test_sanitize_bounds_and_has_a_generic_fallback() -> None:
    assert len(sanitize_failure_message("x" * 5000)) == MAX_MESSAGE_LENGTH
    assert sanitize_failure_message("at Foo.bar (a.js:1:1)") == "The run failed."


# --- logger ------------------------------------------------------------------------------


def _line(stream: io.StringIO) -> dict[str, Any]:
    return json.loads(stream.getvalue().splitlines()[-1])


def test_logger_writes_allowed_fields_only() -> None:
    stream = io.StringIO()
    JsonLogger(stream).log(
        "INFO",
        "runner.transition",
        runId="run-a1",
        status="RUNNING",
        durationMs=12,
        correlationId="11111111-2222-3333-4444-555555555555",
    )
    assert _line(stream) == {
        "level": "INFO", "message": "runner.transition", "runId": "run-a1",
        "status": "RUNNING", "durationMs": 12,
        "correlationId": "11111111-2222-3333-4444-555555555555",
    }  # fmt: skip


def test_logger_rejects_an_unknown_key_in_strict_mode() -> None:
    with pytest.raises(ValueError, match="unknown log field"):
        JsonLogger(io.StringIO(), strict=True).log("INFO", "runner.started", body="{}")


def test_logger_drops_unknown_keys_when_not_strict() -> None:
    stream = io.StringIO()
    JsonLogger(stream, strict=False).log("INFO", "runner.started", body="{}", runId="run-a1")
    assert _line(stream) == {"level": "INFO", "message": "runner.started", "runId": "run-a1"}


def test_logger_refuses_a_message_outside_the_catalogue_and_a_bad_level() -> None:
    logger = JsonLogger(io.StringIO())
    with pytest.raises(ValueError, match="catalogue"):
        logger.log("INFO", "free text with a token")
    with pytest.raises(ValueError, match="level"):
        logger.log("TRACE", "runner.started")


def test_tool_stderr_tail_keeps_20_lines_and_base_names() -> None:
    lines = [f"line {i} reading /opt/sumo/data/file{i}.xml" for i in range(30)]
    tail = tool_stderr_tail("\n".join(lines)).splitlines()
    assert len(tail) == 20
    assert tail[0] == "line 10 reading file10.xml"
    assert "/opt" not in "\n".join(tail)


_POISON = st.sampled_from(
    [
        "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig",
        "https://bucket.s3.amazonaws.com/k?X-Amz-Signature=zz",
        "someone@example.com",
        '{"prompt": "secret instruction"}',
        "arn:aws:iam::123456789012:role/x",
    ]
)


@given(
    extras=st.dictionaries(
        st.text(st.characters(categories=("L", "N")), min_size=1, max_size=12).filter(
            lambda k: k not in ALLOWED_FIELDS
        ),
        _POISON,
        max_size=5,
    ),
    poisoned=st.dictionaries(st.sampled_from(sorted(ALLOWED_FIELDS)), _POISON, max_size=6),
    good=st.sampled_from([{}, {"runId": "run-a1"}, {"count": 3, "step": "patch_apply"}]),
)
def test_property_34_python_log_records_hold_only_allowed_fields(
    extras: dict[str, str], poisoned: dict[str, str], good: dict[str, Any]
) -> None:
    """Feature: simulation-lifecycle, Property 34: Log records hold only allowed fields

    Validates: Requirements 15.5
    """
    stream = io.StringIO()
    poisoned = {k: v for k, v in poisoned.items() if k not in good}
    JsonLogger(stream, strict=False).log(
        "INFO", "runner.step.finished", **extras, **poisoned, **good
    )
    record = _line(stream)
    assert set(record) <= ALLOWED_FIELDS | {"level", "message"}
    text = stream.getvalue()
    for poison in (*extras.values(), *poisoned.values()):
        assert poison not in text
    for key, value in good.items():
        assert record[key] == value
