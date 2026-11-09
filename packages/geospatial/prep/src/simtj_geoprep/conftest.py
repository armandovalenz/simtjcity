"""Captures the stdout log lines of every test in this package for the log-scan test (18.5).

``simtj_geoprep.logging`` gets a ``sys`` stand-in whose ``stdout`` records each line before it
forwards to the current stream. Tests that pass their own stream to ``log`` write elsewhere and
are not recorded.
"""

from __future__ import annotations

import sys
from collections.abc import Iterator

import pytest

from simtj_geoprep import logging as geoprep_logging

_CAPTURED: list[str] = []


class _Tee:
    """Forwards to the stream that is current when the logger writes, and keeps its lines."""

    def write(self, text: str) -> int:
        _CAPTURED.extend(line for line in text.split("\n") if line)
        return sys.stdout.write(text)

    def flush(self) -> None:
        sys.stdout.flush()


class _SysProxy:
    """Stands in for ``sys`` inside ``simtj_geoprep.logging`` only.

    pytest's own capture re-installs ``sys.stdout`` around each phase, so replacing
    ``sys.stdout`` itself would not survive into the test call.
    """

    stdout = _Tee()


@pytest.fixture(autouse=True)
def _tee_stdout(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setattr(geoprep_logging, "sys", _SysProxy())
    yield


@pytest.fixture(scope="session")
def captured_log_lines() -> list[str]:
    """The live list of lines captured so far in this session."""
    return _CAPTURED
