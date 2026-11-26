"""Test support: validate Helper runtime output with the real TypeScript contracts (not exported).

The product agent's Pydantic mirror is more lenient than the Zod schemas ``services/api`` uses
(UTF-16 length, strict objects, ``.optional()`` rejecting ``null``). So a Helper body is only
known to be valid when ``@simtj/contracts`` accepts it. ``check_bodies`` serializes each body
the way the AgentCore runtime does (``json.dumps(..., ensure_ascii=False)``, UTF-8 bytes) and
runs the bytes through ``ErrorEnvelopeSchema`` and the Helper response schemas under ``node``,
against ``packages/contracts/dist``. Needs ``pnpm --filter @simtj/contracts build`` (tsc step).
"""

import base64
import json
import shutil
import subprocess
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[6]
CONTRACTS_DIST = REPO_ROOT / "packages/contracts/dist/index.js"
BRIDGE = Path(__file__).with_name("ts_contracts_bridge.mjs")


class ContractsUnavailable(RuntimeError):
    """``node`` or the built ``@simtj/contracts`` is missing."""


def contracts_unavailable_reason() -> str | None:
    if shutil.which("node") is None:
        return "node is not installed"
    if not CONTRACTS_DIST.is_file():
        return "packages/contracts/dist is missing (run `pnpm --filter @simtj/contracts build`)"
    return None


def runtime_bytes(body: Any) -> bytes:
    """The bytes AgentCore's ``BedrockAgentCoreApp`` writes for a dict the entrypoint returns."""
    return json.dumps(body, ensure_ascii=False).encode("utf-8")


def check_raw(cases: Mapping[str, bytes]) -> dict[str, dict[str, Any]]:
    reason = contracts_unavailable_reason()
    if reason is not None:
        raise ContractsUnavailable(reason)
    node = shutil.which("node")
    assert node is not None
    request = {
        "contractsUrl": CONTRACTS_DIST.as_uri(),
        "cases": [
            {"name": name, "bodyBase64": base64.b64encode(raw).decode()}
            for name, raw in cases.items()
        ],
    }
    done = subprocess.run(
        [node, str(BRIDGE)],
        input=json.dumps(request),
        capture_output=True,
        text=True,
        check=False,
        timeout=60,
    )
    if done.returncode != 0:
        raise ContractsUnavailable(f"ts contracts bridge failed: {done.stderr[-500:]}")
    results: Sequence[dict[str, Any]] = json.loads(done.stdout)
    return {r["name"]: r for r in results}


def check_bodies(bodies: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
    """``{name: {kind, valid, issues, ...}}`` for each body, serialized as the runtime does."""
    return check_raw({name: runtime_bytes(body) for name, body in bodies.items()})
