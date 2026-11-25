"""Evidence reads as the caller (tasks 10.16 and 11.2, Requirements 8.3 to 8.9, 10.5, 11.3).

``EvidenceReader`` is the one HTTP client for SimTJ reads. The worker and the runtime tools share
it, so both read the same evidence the same way: ``Authorization: Bearer <caller token>`` and
``x-correlation-id`` on every SimTJ call (8.9, 11.3), 10 s per call, no retries. A presigned S3
URL is fetched without credentials and only when it is ``https`` on the regional S3 host (10.5).
"""

import os
import re
from dataclasses import dataclass
from typing import Any, Final, NamedTuple
from urllib.parse import urlsplit

import httpx

from simtj_evaluation_agent.contracts import load_json, parse_contract
from simtj_evaluation_agent.tools.caps import HttpOutcome
from simtj_evaluation_agent.worker.bundle import EvidenceBundle, RunEvidence

READ_TIMEOUT_SECONDS: Final = 10.0
_BASE_URL_CACHE: dict[str, str] = {}
_MANIFEST_CHECKSUM_CATEGORY: Final = "MANIFEST_CHECKSUM"


def load_api_base_url(ssm: Any, parameter_name: str) -> str:
    """``/simtj/<env>/evaluation/apiBaseUrl``, read once per container (EA-17)."""
    cached = _BASE_URL_CACHE.get(parameter_name)
    if cached is None:
        response = ssm.get_parameter(Name=parameter_name)
        cached = str(response["Parameter"]["Value"]).rstrip("/")
        _BASE_URL_CACHE[parameter_name] = cached
    return cached


def reset_base_url_cache() -> None:
    """Test support: forget cached parameter values."""
    _BASE_URL_CACHE.clear()


class Response(NamedTuple):
    """A read result: status, parsed JSON body (when 2xx or a JSON error) and timeout flag."""

    status: int | None
    body: Any = None
    timed_out: bool = False

    @property
    def outcome(self) -> HttpOutcome:
        return HttpOutcome(self.status, self.timed_out)

    @property
    def ok(self) -> bool:
        return not self.timed_out and self.status is not None and 200 <= self.status < 300


def _regional_s3_host(region: str) -> re.Pattern[str]:
    escaped = re.escape(region)
    return re.compile(
        rf"^(?:[a-z0-9][a-z0-9.-]*\.)?s3(?:[.-]dualstack)?\.{escaped}\.amazonaws\.com$"
    )


class EvidenceReader:
    def __init__(
        self,
        base_url: str,
        access_token: str,
        correlation_id: str,
        *,
        client: httpx.Client | None = None,
        region: str | None = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._token = access_token
        self.correlation_id = correlation_id
        self._client = client or httpx.Client(timeout=READ_TIMEOUT_SECONDS)
        self._s3_host = _regional_s3_host(region or os.environ["AWS_REGION"])

    def _get(self, url: str, headers: dict[str, str]) -> Response:
        try:
            response = self._client.get(url, headers=headers, timeout=READ_TIMEOUT_SECONDS)
        except httpx.TimeoutException:
            return Response(None, timed_out=True)
        except httpx.HTTPError:
            return Response(None)
        try:
            body = load_json(response.content) if response.content else None
        except ValueError:
            body = None
        return Response(response.status_code, body)

    def get_json(self, path: str) -> Response:
        return self._get(
            f"{self._base_url}{path}",
            {"Authorization": f"Bearer {self._token}", "x-correlation-id": self.correlation_id},
        )

    def get_presigned(self, url: str) -> tuple[Response, bytes | None]:
        """Fetch a presigned object. Anything but ``https`` on the regional S3 host is refused."""
        parts = urlsplit(url)
        if (
            parts.scheme != "https"
            or not parts.hostname
            or not self._s3_host.fullmatch(parts.hostname)
        ):
            return Response(None), None
        try:
            response = self._client.get(url, timeout=READ_TIMEOUT_SECONDS)
        except httpx.TimeoutException:
            return Response(None, timed_out=True), None
        except httpx.HTTPError:
            return Response(None), None
        return Response(response.status_code), response.content


@dataclass(frozen=True)
class EvidenceUnavailable:
    """A 403 or 404 on the comparison, or a 5xx or timeout anywhere: ``EVIDENCE_UNAVAILABLE``."""

    reason: str


def _run_evidence(reader: EvidenceReader, run_id: str) -> RunEvidence | EvidenceUnavailable:
    run_response = reader.get_json(f"/runs/{run_id}")
    if not run_response.ok or not isinstance(run_response.body, dict):
        return EvidenceUnavailable("RUN_READ")
    status = run_response.body.get("status")
    results = reader.get_json(f"/runs/{run_id}/results")
    if results.timed_out or results.status is None or results.status >= 502:
        return EvidenceUnavailable("RESULTS_READ")
    if results.status == 409:
        return RunEvidence(
            run_id=run_id, status=status, results_kind="CONFLICT", run=run_response.body
        )
    if results.status == 404:
        return RunEvidence(
            run_id=run_id, status=status, results_kind="NOT_FOUND", run=run_response.body
        )
    if results.status == 500:
        category = results.body.get("category") if isinstance(results.body, dict) else None
        if category == _MANIFEST_CHECKSUM_CATEGORY:
            return RunEvidence(
                run_id=run_id, status=status, results_kind="CHECKSUM_FAILURE", run=run_response.body
            )
        return EvidenceUnavailable("RESULTS_READ")
    if not results.ok or not isinstance(results.body, dict):
        return EvidenceUnavailable("RESULTS_READ")
    manifest = results.body.get("manifest")
    metrics: bytes | None = None
    if isinstance(manifest, dict):
        for entry in results.body.get("urls", []):
            if isinstance(entry, dict) and entry.get("s3Key") == manifest.get("metricsKey"):
                outcome, metrics = reader.get_presigned(str(entry.get("url", "")))
                if outcome.timed_out or outcome.status is None or outcome.status >= 500:
                    return EvidenceUnavailable("METRICS_READ")
                if not outcome.ok:
                    metrics = None
    return RunEvidence(
        run_id=run_id,
        status=status,
        results_kind="OK",
        run=run_response.body,
        manifest=manifest if isinstance(manifest, dict) else None,
        metrics_bytes=metrics,
    )


def load_evidence(
    reader: EvidenceReader, comparison_id: str
) -> EvidenceBundle | EvidenceUnavailable:
    """The comparison, then per ``provenance`` run its status, manifest and ``metrics.json``."""
    response = reader.get_json(f"/comparisons/{comparison_id}")
    if not response.ok:
        return EvidenceUnavailable("COMPARISON_READ")
    parsed = parse_contract("ComparisonResult", response.body)
    if not parsed.ok:
        return EvidenceUnavailable("COMPARISON_INVALID")
    comparison = parsed.value
    runs: list[RunEvidence] = []
    for entry in comparison.provenance:  # type: ignore[union-attr]
        evidence = _run_evidence(reader, entry.run_id)
        if isinstance(evidence, EvidenceUnavailable):
            return evidence
        runs.append(evidence)
    return EvidenceBundle(comparison=comparison, runs=tuple(runs))  # type: ignore[arg-type]
