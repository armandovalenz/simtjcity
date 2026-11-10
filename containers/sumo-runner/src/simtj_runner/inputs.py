"""Read and verify the Run_Input_Manifest and every artifact it lists (design step 1, 2.3, 2.4).

Nothing is processed before this returns: every artifact is fetched and its SHA-256 compared with
the manifest first (3.21). A missing artifact, a mismatch or an invalid manifest exits ``2``.
Demand objects are only read here and never written back (3.10).
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any, Final

from simtj_contracts import parse_contract

from simtj_runner.checksums import sha256_checksum
from simtj_runner.context import RunContext
from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.ports import BlobStore, ObjectMissing

ROLES: Final[tuple[str, ...]] = (
    "network",
    "networkManifest",
    "roads",
    "patchSet",
    "demandManifest",
    "vtypes",
    "routes",
)


@dataclass(frozen=True)
class VerifiedInputs:
    manifest: Any  # simtj_contracts.RunInputManifest
    artifacts: dict[str, bytes]  # role -> verified bytes


def _input_failure(template_key: str) -> RunnerFailure:
    return RunnerFailure(RunnerExit.INPUT_MISSING, template_key)


def _fetch(store: BlobStore, key: str) -> bytes:
    try:
        return store.get(key)
    except ObjectMissing:
        raise _input_failure("INPUT_ARTIFACT_MISSING") from None


def read_run_inputs(store: BlobStore, ctx: RunContext) -> VerifiedInputs:
    raw = _fetch(store, ctx.run_input_manifest_key)
    try:
        document = json.loads(raw)
    except ValueError:
        raise _input_failure("RUN_INPUT_INVALID") from None
    result = parse_contract("RunInputManifest", document)
    if not result.ok or result.value is None:
        raise _input_failure("RUN_INPUT_INVALID")
    manifest = result.value
    if (
        manifest.run_id != ctx.run_id
        or manifest.output_prefix != ctx.output_prefix
        or manifest.project_id != ctx.project_id
    ):
        raise _input_failure("RUN_INPUT_INVALID")
    roles = sorted(entry.role for entry in manifest.artifacts)
    if roles != sorted(ROLES):
        raise _input_failure("RUN_INPUT_INVALID")
    artifacts: dict[str, bytes] = {}
    for entry in sorted(manifest.artifacts, key=lambda e: e.role):
        body = _fetch(store, entry.s3_key)
        if sha256_checksum(body) != entry.checksum:
            raise _input_failure("INPUT_CHECKSUM_MISMATCH")
        artifacts[entry.role] = body
    return VerifiedInputs(manifest, artifacts)
