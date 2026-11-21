"""The Comparison_Service port for the pair request form (task 10.1, 1.7, 1.8, 6.4, 11.3, EA-5).

``POST /comparisons`` is called with the caller's bearer token and ``x-correlation-id``, and with
no ``requireComparable`` field (1.7): an incomparable result is still a result, and it is
disclosed, not compared. ``services/comparison`` is the single producer of the numbers.
"""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final, Protocol

import httpx

from simtj_evaluation_agent.contracts import load_json

COMPARISON_TIMEOUT_SECONDS: Final = 10.0
_RUN_STATUS_MESSAGE: Final = re.compile(r"^Run status is ([A-Z_]+)\.$")
_COMPARISON_RUN_PATH: Final = re.compile(r"^/comparisonRunIds/([0-9]+)$")


@dataclass(frozen=True)
class Ok:
    comparison_id: str


@dataclass(frozen=True)
class Insufficient:
    """Runs that are not ``SUCCEEDED``: ``(runId, status)`` in request order (6.4)."""

    runs: tuple[tuple[str, str | None], ...]


@dataclass(frozen=True)
class PassThrough:
    """Any other 4xx: same status, code and ``fieldErrors`` go back to the caller (1.8)."""

    status: int
    envelope: Mapping[str, Any]


@dataclass(frozen=True)
class Unavailable:
    pass


ComparisonOutcome = Ok | Insufficient | PassThrough | Unavailable


class ComparisonClient(Protocol):
    def create(
        self,
        project_id: str,
        baseline_run_id: str,
        comparison_run_ids: Sequence[str],
        *,
        access_token: str,
        correlation_id: str,
    ) -> ComparisonOutcome: ...


def _field_errors(envelope: Mapping[str, Any]) -> list[Mapping[str, Any]]:
    raw = envelope.get("fieldErrors")
    return [e for e in raw if isinstance(e, Mapping)] if isinstance(raw, list) else []


def _run_for_path(path: object, baseline: str, candidates: Sequence[str]) -> str | None:
    if path == "/baselineRunId":
        return baseline
    match = _COMPARISON_RUN_PATH.fullmatch(path) if isinstance(path, str) else None
    if match is not None and int(match.group(1)) < len(candidates):
        return candidates[int(match.group(1))]
    return None


def map_comparison_response(
    status: int | None,
    body: Any,
    *,
    baseline_run_id: str,
    comparison_run_ids: Sequence[str],
    timed_out: bool = False,
) -> ComparisonOutcome:
    """EA-5. 200 or 201 is ``Ok``; a 400 whose field errors are all ``RUN_NOT_SUCCEEDED`` is
    ``Insufficient``; any other 4xx passes through; a 5xx, a timeout or a malformed body is
    ``Unavailable``."""
    if timed_out or status is None:
        return Unavailable()
    if status in (200, 201):
        comparison_id = body.get("comparisonId") if isinstance(body, Mapping) else None
        return Ok(comparison_id) if isinstance(comparison_id, str) else Unavailable()
    if status >= 500 or not isinstance(body, Mapping) or not 400 <= status < 500:
        return Unavailable()
    errors = _field_errors(body)
    if status == 400 and errors and all(e.get("code") == "RUN_NOT_SUCCEEDED" for e in errors):
        runs: list[tuple[str, str | None]] = []
        for error in errors:
            run_id = _run_for_path(error.get("path"), baseline_run_id, comparison_run_ids)
            message = error.get("message")
            found = _RUN_STATUS_MESSAGE.fullmatch(message) if isinstance(message, str) else None
            if run_id is None:
                return PassThrough(status, body)
            runs.append((run_id, found.group(1) if found else None))
        return Insufficient(tuple(runs))
    return PassThrough(status, body)


class HttpComparisonClient:
    """httpx client: 10 s, no retries (1.7). The base URL comes from SSM (EA-17)."""

    def __init__(self, base_url: str, client: httpx.Client | None = None) -> None:
        self._base_url = base_url.rstrip("/")
        self._client = client or httpx.Client(timeout=COMPARISON_TIMEOUT_SECONDS)

    def create(
        self,
        project_id: str,
        baseline_run_id: str,
        comparison_run_ids: Sequence[str],
        *,
        access_token: str,
        correlation_id: str,
    ) -> ComparisonOutcome:
        payload = {
            "projectId": project_id,
            "baselineRunId": baseline_run_id,
            "comparisonRunIds": list(comparison_run_ids),
        }
        try:
            response = self._client.post(
                f"{self._base_url}/comparisons",
                json=payload,
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "x-correlation-id": correlation_id,
                },
            )
        except httpx.HTTPError:
            return Unavailable()
        try:
            body = load_json(response.content)
        except ValueError:
            body = None
        return map_comparison_response(
            response.status_code,
            body,
            baseline_run_id=baseline_run_id,
            comparison_run_ids=comparison_run_ids,
        )
