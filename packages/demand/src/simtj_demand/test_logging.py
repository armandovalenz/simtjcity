import io
import json

import pytest

from simtj_demand import logging as dlog
from simtj_demand.logging import JsonLogger

CID = "11111111-2222-4333-8444-555555555555"


def _lines(buf: io.StringIO) -> list[dict[str, object]]:
    return [json.loads(line) for line in buf.getvalue().splitlines()]


def test_line_has_correlation_id_and_fields() -> None:
    buf = io.StringIO()
    JsonLogger(CID, buf).log("INFO", "demand.build.started", projectId="prj-1", seed=7)
    assert _lines(buf) == [
        {
            "level": "INFO",
            "message": "demand.build.started",
            "correlationId": CID,
            "projectId": "prj-1",
            "seed": 7,
        }
    ]


def test_correlation_id_on_every_line_and_not_overridable() -> None:
    buf = io.StringIO()
    lg = JsonLogger(CID, buf)
    lg.log("INFO", "demand.build.started")
    lg.log("ERROR", "demand.build.failed", errorCode="DEMAND_EMPTY", correlationId="other")
    assert [row["correlationId"] for row in _lines(buf)] == [CID, CID]


def test_unknown_field_rejected_under_tests() -> None:
    buf = io.StringIO()
    with pytest.raises(ValueError, match="unknown log field"):
        JsonLogger(CID, buf).log("INFO", "demand.build.started", prompt="secret")
    assert buf.getvalue() == ""


def test_unknown_field_dropped_in_production(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("PYTEST_CURRENT_TEST")
    buf = io.StringIO()
    JsonLogger(CID, buf).log("INFO", "demand.build.started", prompt="secret", seed=1)
    (row,) = _lines(buf)
    assert "prompt" not in row
    assert row["seed"] == 1


def test_message_outside_catalogue_rejected() -> None:
    with pytest.raises(ValueError, match="catalogue"):
        JsonLogger(CID, io.StringIO()).log("INFO", "free text message")


def test_unknown_level_rejected() -> None:
    with pytest.raises(ValueError, match="level"):
        JsonLogger(CID, io.StringIO()).log("TRACE", "demand.build.started")


def test_module_log_requires_binding(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(dlog, "_bound", None)
    with pytest.raises(RuntimeError):
        dlog.log("INFO", "demand.build.started")
    dlog.bind_correlation_id(CID)
    dlog.log("INFO", "demand.build.started", tripCount=3)
    out = json.loads(capsys.readouterr().out)
    assert out["correlationId"] == CID
    assert out["tripCount"] == 3
