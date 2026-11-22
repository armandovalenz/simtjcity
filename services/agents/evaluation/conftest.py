"""pytest hooks for the evaluation product agent (task 14.5, Requirement 15).

- ``no_network``: the Recorded_Model eval tests may not reach a non-loopback host, and may not
  construct a ``bedrock-runtime`` or ``bedrock-agentcore`` client (15.2, 15.5).
- The session summary says which model mode ran. A recorded model is not a live model.
- ``live`` tests are skipped unless the live environment is fully configured (15.7). They use the
  root ``live`` marker. This file adds no Hypothesis settings (the root conftest owns them).
"""

import os
import socket
from collections.abc import Iterator
from typing import Any

import pytest

LIVE_SKIP_REASON = "live environment not configured"
LIVE_ENV_VARS = (
    "SIMTJ_LIVE_API_BASE_URL",
    "SIMTJ_LIVE_ACCESS_TOKEN",
    "SIMTJ_LIVE_BASELINE_RUN_ID",
    "SIMTJ_LIVE_CANDIDATE_RUN_ID",
)
RECORDED_MARKER = "recorded-model::"
_BLOCKED_CLIENTS = ("bedrock-runtime", "bedrock-agentcore")
_LOOPBACK = ("127.0.0.1", "::1", "localhost")


def live_configured(environ: dict[str, str] | None = None) -> bool:
    env = os.environ if environ is None else environ
    return env.get("SIMTJ_LIVE_AGENT_TESTS") == "1" and all(env.get(v) for v in LIVE_ENV_VARS)


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    if live_configured():
        return
    skip = pytest.mark.skip(reason=LIVE_SKIP_REASON)
    for item in items:
        if item.get_closest_marker("live") is not None:
            item.add_marker(skip)


def _is_eval_test(nodeid: str) -> bool:
    return "/evals/" in nodeid or nodeid.startswith("evals/")


@pytest.fixture(autouse=True)
def no_network(request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Block non-loopback sockets and Bedrock client construction for the eval tests."""
    if not _is_eval_test(request.node.nodeid) or request.node.get_closest_marker("live"):
        yield  # live tests (never run here) talk to a deployed environment by design
        return
    real_connect = socket.socket.connect

    def guarded_connect(self: socket.socket, address: Any) -> Any:
        host = address[0] if isinstance(address, tuple) else address
        if isinstance(host, str) and host not in _LOOPBACK and not host.startswith("/"):
            raise OSError("network access is blocked in the Recorded_Model eval tests")
        return real_connect(self, address)

    monkeypatch.setattr(socket.socket, "connect", guarded_connect)
    import botocore.session

    real_create = botocore.session.Session.create_client

    def guarded_create(self: Any, service_name: str, *args: Any, **kwargs: Any) -> Any:
        if service_name in _BLOCKED_CLIENTS:
            raise RuntimeError(f"a {service_name} client cannot be built in the eval tests")
        return real_create(self, service_name, *args, **kwargs)

    monkeypatch.setattr(botocore.session.Session, "create_client", guarded_create)
    yield


def pytest_terminal_summary(terminalreporter: Any) -> None:
    ran = [
        report.nodeid
        for outcome in ("passed", "failed")
        for report in terminalreporter.stats.get(outcome, [])
        if RECORDED_MARKER in getattr(report, "nodeid", "") and report.when == "call"
    ]
    if ran:
        terminalreporter.write_sep("-", "MODEL MODE: RECORDED (not a live model)")
        terminalreporter.write_line(
            f"{len(ran)} recorded-model test(s) replayed authored or captured turns; "
            "no Bedrock or AWS call was made."
        )
    skipped_live = [
        r for r in terminalreporter.stats.get("skipped", []) if "test_live_eval" in r.nodeid
    ]
    if skipped_live:
        terminalreporter.write_line(f"live tests skipped: {LIVE_SKIP_REASON}")
