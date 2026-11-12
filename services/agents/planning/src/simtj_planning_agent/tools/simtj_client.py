"""HTTP read client of the Planning_Tools (Requirements 2.2, 2.10, 6.7, 12.1; PA-1, PA-13).

Every read goes to the SimTJ read APIs as the caller: ``Authorization: Bearer <caller token>``
and ``x-correlation-id``, so each read passes the same JWT authorizer, ``authorize()`` and
membership read as a direct user call (2.2, 15.6). The runtime holds no S3 or DynamoDB
permission (12.1); artifacts are fetched through presigned URLs, and only ``https`` URLs on the
S3 host of the deployment region are accepted.

The token comes from the allowlisted header of the AgentCore request context (checked against
the pinned ``bedrock-agentcore`` 1.25.0: ``RequestContext.request_headers`` is a
``dict[str, str]``, R-08). It is never logged, never placed in the model context and never
returned by a tool.

The SSM read of the API base URL is the only ``boto3`` use under ``agent/`` and ``tools/``.
"""

from collections.abc import Mapping
from typing import Any, Final
from urllib.parse import urlsplit

import httpx
from simtj_contracts import load_json

from simtj_planning_agent.tools.caps import HttpOutcome

TOKEN_HEADER: Final = "X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token"
CORRELATION_HEADER: Final = "x-correlation-id"
REQUEST_TIMEOUT_SECONDS: Final = 10.0
API_BASE_URL_PARAMETER: Final = "/simtj/{env}/planning/apiBaseUrl"

_BASE_URL_CACHE: dict[str, str] = {}


class MissingAccessToken(Exception):
    """The invocation carried no caller token header."""


def access_token_from_context(context: Any) -> str:
    """The caller token from ``context.request_headers`` (case-insensitive header name)."""
    headers: Mapping[str, str] = getattr(context, "request_headers", None) or {}
    wanted = TOKEN_HEADER.lower()
    for name, value in headers.items():
        if name.lower() == wanted and isinstance(value, str) and value:
            return value
    raise MissingAccessToken("access token header missing")


def load_api_base_url(ssm_client: Any, env_name: str) -> str:
    """``/simtj/<env>/planning/apiBaseUrl``, read once per container and cached (PA-13)."""
    if env_name not in _BASE_URL_CACHE:
        name = API_BASE_URL_PARAMETER.format(env=env_name)
        value = ssm_client.get_parameter(Name=name)["Parameter"]["Value"]
        if not isinstance(value, str) or not value.startswith("https://"):
            raise ValueError("planning apiBaseUrl must be an https URL")
        _BASE_URL_CACHE[env_name] = value.rstrip("/")
    return _BASE_URL_CACHE[env_name]


def is_s3_presigned_host(url: str, region: str) -> bool:
    """``https`` on ``s3.<region>.amazonaws.com`` or a virtual-hosted bucket of that region."""
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    regional = f"s3.{region.lower()}.amazonaws.com"
    return parts.scheme == "https" and (host == regional or host.endswith("." + regional))


class SimtjReadClient:
    """One client per attempt. ``transport`` is injected in tests (``httpx.MockTransport``)."""

    def __init__(
        self,
        base_url: str,
        access_token: str,
        correlation_id: str,
        region: str,
        *,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._base = base_url.rstrip("/")
        self._token = access_token
        self._correlation_id = correlation_id
        self._region = region
        self._http = httpx.Client(
            timeout=REQUEST_TIMEOUT_SECONDS,
            transport=transport or httpx.HTTPTransport(retries=0),
            follow_redirects=False,
        )

    def _outcome(self, response: httpx.Response) -> HttpOutcome:
        if not 200 <= response.status_code <= 299:
            return HttpOutcome(response.status_code)  # the body is never read (2.2)
        try:
            return HttpOutcome(response.status_code, load_json(response.content))
        except ValueError:
            return HttpOutcome(502)

    def get_json(self, path: str) -> HttpOutcome:
        """``GET <base><path>`` with the caller token and the correlation ID (2.10)."""
        if not path.startswith("/") or "://" in path:
            raise ValueError("path must be relative to the API base URL")
        headers = {
            "Authorization": f"Bearer {self._token}",
            CORRELATION_HEADER: self._correlation_id,
            "Accept": "application/json",
        }
        try:
            return self._outcome(self._http.get(self._base + path, headers=headers))
        except httpx.TimeoutException:
            return HttpOutcome(None, timed_out=True)
        except httpx.HTTPError:
            return HttpOutcome(503)

    def get_presigned(self, url: str) -> HttpOutcome:
        """A presigned S3 GET. Any other scheme or host is refused without a request."""
        if not is_s3_presigned_host(url, self._region):
            return HttpOutcome(403)
        try:
            return self._outcome(
                self._http.get(url, headers={CORRELATION_HEADER: self._correlation_id})
            )
        except httpx.TimeoutException:
            return HttpOutcome(None, timed_out=True)
        except httpx.HTTPError:
            return HttpOutcome(503)

    def close(self) -> None:
        self._http.close()
