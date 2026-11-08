"""Task 23.6, Python side. Requirements 18.5, 22.11, 25.20, 29.18.

The file name sorts last, so by the time ``test_suite_log_output_is_clean`` runs, every earlier
test of this package has written its log lines into the capture of ``conftest.py``. The scan fails
on a JWT-shaped string, ``Authorization``, ``X-Amz-Signature``, an email, a display name, an S3
object key or a request body string fixture.
"""

from __future__ import annotations

import io
import re

import pytest

from simtj_geoprep.logging import log

_JWT = re.compile(r"eyJ[\w-]+\.[\w-]+\.[\w-]*")
_AUTHORIZATION = re.compile(r"authorization", re.IGNORECASE)
_SIGNATURE = re.compile(r"x-amz-(signature|credential|security-token)", re.IGNORECASE)
_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+")
_S3_KEY = re.compile(r"projects/[a-z0-9-]+/")
_DISPLAY_NAMES = ("Ana Fixture Name", "Fixture Name")
_BODY_STRINGS = ("Zona Rio", "Ruta 7", "Route 100", "not-the-declared-type", "zzUndeclared")


def violations(lines: list[str]) -> list[str]:
    found: list[str] = []
    for line in lines:
        rules = {
            "JWT": bool(_JWT.search(line)),
            "Authorization": bool(_AUTHORIZATION.search(line)),
            "presigned signature": bool(_SIGNATURE.search(line)),
            "email": bool(_EMAIL.search(line)),
            "display name": any(name in line for name in _DISPLAY_NAMES),
            "request body string": any(text in line for text in _BODY_STRINGS),
            "S3 key": bool(_S3_KEY.search(line)),
        }
        found.extend(f"{rule}: {line}" for rule, hit in rules.items() if hit)
    return found


@pytest.mark.parametrize(
    "line",
    [
        '{"message":"eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2ln"}',
        '{"message":"Authorization: Bearer abc"}',
        '{"message":"https://s3/x?X-Amz-Signature=abc"}',
        '{"message":"ana@example.test"}',
        '{"message":"Ana Fixture Name"}',
        '{"message":"Ruta 7"}',
        '{"message":"projects/prj-1/areas/a.json"}',
    ],
)
def test_scanner_reports_every_forbidden_shape(line: str) -> None:
    assert violations([line]) != []


def test_logger_lines_of_the_closed_field_set_are_clean() -> None:
    buf = io.StringIO()
    log(buf, level="info", message="step finished", step="extract", durationMs=12, count=3)
    assert violations(buf.getvalue().splitlines()) == []


def test_suite_log_output_is_clean(captured_log_lines: list[str]) -> None:
    # The suite writes log lines (task, CLI and netconvert tests); an empty capture would
    # mean the scan inspected nothing.
    json_lines = [line for line in captured_log_lines if line.startswith("{")]
    assert json_lines, "no log line was captured from the simtj_geoprep suite"
    assert violations(captured_log_lines) == []
