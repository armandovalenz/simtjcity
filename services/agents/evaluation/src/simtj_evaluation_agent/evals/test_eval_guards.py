"""Tests for the eval-suite guards in ``conftest.py`` (task 14.5): no network, live gate."""

import importlib.util
import socket
from pathlib import Path

import boto3
import pytest

_CONFTEST = Path(__file__).resolve().parents[3] / "conftest.py"
_spec = importlib.util.spec_from_file_location("simtj_evaluation_conftest", _CONFTEST)
assert _spec is not None and _spec.loader is not None
conftest = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(conftest)

FULL = {
    "SIMTJ_LIVE_AGENT_TESTS": "1",
    "SIMTJ_LIVE_API_BASE_URL": "https://api.example.test",
    "SIMTJ_LIVE_ACCESS_TOKEN": "FAKE-token",
    "SIMTJ_LIVE_BASELINE_RUN_ID": "run-baseline0",
    "SIMTJ_LIVE_CANDIDATE_RUN_ID": "run-candidate0",
}


def test_a_non_loopback_connection_is_blocked_in_the_eval_tests() -> None:
    with socket.socket() as sock, pytest.raises(OSError, match="blocked"):
        sock.connect(("203.0.113.7", 443))  # TEST-NET-3: never routable


def test_bedrock_clients_cannot_be_constructed_in_the_eval_tests() -> None:
    for service in ("bedrock-runtime", "bedrock-agentcore"):
        with pytest.raises(RuntimeError, match="cannot be built"):
            boto3.client(
                service, region_name="us-test-1", aws_access_key_id="x", aws_secret_access_key="y"
            )


def test_the_live_gate_needs_the_flag_and_every_variable() -> None:
    assert conftest.live_configured(FULL) is True
    assert conftest.live_configured({}) is False
    assert conftest.live_configured({**FULL, "SIMTJ_LIVE_AGENT_TESTS": "0"}) is False
    for name in conftest.LIVE_ENV_VARS:
        assert conftest.live_configured({k: v for k, v in FULL.items() if k != name}) is False
    assert conftest.LIVE_SKIP_REASON == "live environment not configured"
