"""In-process runtime for tests (test support, not exported).

``InProcessRuntime`` is a ``RuntimeInvoker`` that calls ``agent.app.run_attempt`` directly with
an injected model (SYNTHETIC scripted or Recorded_Model) and the Fixture_Api, so the worker,
the real Strands loop, the real tools and the guard run together with no network.
"""

from collections.abc import Callable
from typing import Any

from strands.models import Model

from simtj_planning_agent.agent.app import run_attempt
from simtj_planning_agent.testing.fixture_api import API_BASE, REGION, FixtureApi
from simtj_planning_agent.tools.simtj_client import SimtjReadClient
from simtj_planning_agent.worker.invoke import (
    AgentInvocationPayload,
    AgentInvocationResponse,
)


def fixture_client_factory(api: FixtureApi) -> Callable[[str, str, str], SimtjReadClient]:
    def factory(_project_id: str, token: str, correlation_id: str) -> SimtjReadClient:
        return SimtjReadClient(API_BASE, token, correlation_id, REGION, transport=api.transport())

    return factory


def fixed_bytes(seed: int = 7) -> Callable[[int], bytes]:
    """Deterministic nonce bytes for tests (production uses ``os.urandom``)."""
    counter = {"n": seed}

    def source(n: int) -> bytes:
        counter["n"] += 1
        return counter["n"].to_bytes(n, "big")

    return source


class InProcessRuntime:
    """``RuntimeInvoker`` FAKE: the real attempt, in process, with an injected model."""

    def __init__(
        self,
        api: FixtureApi,
        models: Callable[[int], Model],
        model_id: str,
        *,
        random_bytes: Callable[[int], bytes] | None = None,
        monotonic: Callable[[], float] | None = None,
    ) -> None:
        self.api = api
        self._monotonic = monotonic
        self._models = models
        self._model_id = model_id
        self._random = random_bytes or fixed_bytes()
        self.calls = 0
        self.responses: list[dict[str, Any]] = []

    def invoke(
        self,
        payload: AgentInvocationPayload,
        access_token: str,
        session: str,
        timeout_seconds: float,
    ) -> AgentInvocationResponse:
        self.calls += 1
        wire = run_attempt(
            payload.wire(),
            access_token,
            model=self._models(self.calls),
            model_id=self._model_id,
            client_factory=fixture_client_factory(self.api),
            random_bytes=self._random,
            **({"monotonic": self._monotonic} if self._monotonic is not None else {}),
        )
        self.responses.append(wire)
        return AgentInvocationResponse.model_validate(wire)
