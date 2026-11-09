"""The suite-wide log sanitization check detects what it claims to detect (10.4)."""

import json

import pytest

from simtj_demand.logging import JsonLogger
from simtj_demand.testing.log_guard import find_log_violations

CID = "11111111-2222-4333-8444-555555555555"


@pytest.mark.parametrize(
    "text",
    [
        "https://s3/x?X-Amz-Signature=abc",
        "Eclipse SUMO od2trips Version 1.28.0",
        '{"odMatrix":[]}',
        '"vehiclesPerHour":60',
        '{"message":"demand.build.started","level":"INFO","prompt":"x"}',
    ],
)
def test_detector_flags(text: str) -> None:
    assert find_log_violations(text) != []


def test_detector_accepts_a_catalogue_line() -> None:
    line = json.dumps(
        {"level": "INFO", "message": "demand.build.completed", "durationMs": 5, "tripCount": 3}
    )
    assert find_log_violations(line + "\n") == []


def test_json_logger_output_is_clean() -> None:
    JsonLogger(CID).log("INFO", "demand.build.started", projectId="prj-1", seed=1)
