"""Tests for containers/sumo-runner/scripts/check_sumo_pin.py (requirements 2.7, 2.8)."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

_SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "check_sumo_pin.py"
_spec = importlib.util.spec_from_file_location("check_sumo_pin", _SCRIPT)
assert _spec is not None and _spec.loader is not None
pin = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(pin)

LOCK = """
version = 1

[[package]]
name = "boto3"
version = "1.43.126"

[[package]]
name = "eclipse-sumo"
version = "1.28.0"
source = { registry = "https://pypi.org/simple" }
"""


def test_matching_pin_passes(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    lock = tmp_path / "uv.lock"
    lock.write_text(LOCK, encoding="utf-8")
    assert pin.main(["--expected", "1.28.0", str(lock)]) == 0
    assert "matches" in capsys.readouterr().out


def test_mismatching_pin_fails(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    lock = tmp_path / "uv.lock"
    lock.write_text(LOCK, encoding="utf-8")
    assert pin.main(["--expected", "1.27.0", str(lock)]) == 1
    assert "1.27.0" in capsys.readouterr().err


def test_missing_pin_fails() -> None:
    assert pin.check("1.28.0", 'version = 1\n[[package]]\nname = "boto3"\nversion = "1"\n')


def test_duplicate_pin_fails() -> None:
    assert pin.check("1.28.0", LOCK + LOCK.split("version = 1")[1])


def test_empty_expected_fails() -> None:
    assert pin.check("", LOCK)


def test_unreadable_lock_fails(tmp_path: Path) -> None:
    assert pin.main(["--expected", "1.28.0", str(tmp_path / "absent.lock")]) == 1
    bad = tmp_path / "bad.lock"
    bad.write_text("not = [toml", encoding="utf-8")
    assert pin.main(["--expected", "1.28.0", str(bad)]) == 1


def test_real_lock_pin_matches_runner_dependency() -> None:
    lock = Path(__file__).resolve().parents[4] / "uv.lock"
    versions = pin.locked_versions(lock.read_text(encoding="utf-8"))
    assert len(versions) == 1
    assert pin.check(versions[0], lock.read_text(encoding="utf-8")) is None
