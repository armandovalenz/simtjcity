"""A Python STUB of the Approval_Endpoint (REQ-GEOSPATIAL-PERSISTENCE-23 as amended for G1).

Test support only. The real endpoint belongs to ``geo-agent`` in ``services/api``; this stub
exists so the planning side can test its half of the contract: the Proposal_Pointer and
Proposal_Artifact it writes, the merge through ``simtj_contracts.merge_candidate_operations``
and the human approval gate. Mechanical validation is injected; the contract test passes the
REAL TypeScript ``validatePatchSet`` through the engine bridge. It records the operations it
would validate and the scenario versions it would create, in memory.
"""

import hashlib
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from simtj_contracts import load_json, merge_candidate_operations, parse_contract, to_wire

from simtj_planning_agent.access import decide_access
from simtj_planning_agent.ports import ArtifactReader, PlanningStore

type Validator = Callable[[str, list[dict[str, Any]]], list[dict[str, Any]]]
_FORBIDDEN_BODY_FIELDS = frozenset({"patchSet", "operations", "parentVersionId"})


@dataclass
class ApprovalStub:
    store: PlanningStore
    artifacts: ArtifactReader
    validator: Validator
    source_operations: Mapping[tuple[str, str], list[dict[str, Any]]]  # (scenario, version)
    heads: dict[str, str]  # scenarioId -> headVersionId
    versions: list[dict[str, Any]] = field(default_factory=list)
    validated: list[list[dict[str, Any]]] = field(default_factory=list)
    _replies: dict[tuple[str, str], tuple[str, tuple[int, dict[str, Any]]]] = field(
        default_factory=dict
    )

    def approve(
        self,
        *,
        project_id: str,
        proposal_id: str,
        candidate_id: str,
        role: str | None,
        sub: str,
        is_member: bool,
        project_exists: bool,
        idempotency_key: str | None,
        body: Mapping[str, Any],
    ) -> tuple[int, dict[str, Any]]:
        access = decide_access(role, "proposal.approve", is_member, project_exists)
        if not access.allowed:
            assert access.status is not None and access.code is not None
            return access.status, {"code": access.code}
        if not idempotency_key:
            return 400, {"code": "VALIDATION_ERROR", "path": "/headers/idempotency-key"}
        fingerprint = hashlib.sha256(repr(sorted(body.items())).encode()).hexdigest()
        replay = self._replies.get((sub, idempotency_key))
        if replay is not None:
            if replay[0] != fingerprint:
                return 409, {"code": "IDEMPOTENCY_CONFLICT"}
            return replay[1]
        reply = self._approve(project_id, proposal_id, candidate_id, sub, body)
        if reply[0] < 500:
            self._replies[(sub, idempotency_key)] = (fingerprint, reply)
        return reply

    def _approve(
        self,
        project_id: str,
        proposal_id: str,
        candidate_id: str,
        sub: str,
        body: Mapping[str, Any],
    ) -> tuple[int, dict[str, Any]]:
        if _FORBIDDEN_BODY_FIELDS & set(body) or set(body) != {"expectedHeadVersionId"}:
            return 400, {"code": "VALIDATION_ERROR"}  # 23.4
        pointer = self.store.get(f"PROPOSAL#{proposal_id}", "META")
        if pointer is None or pointer.get("projectId") != project_id:
            return 404, {"code": "NOT_FOUND"}  # 23.2
        raw = self.artifacts.get(pointer["resultS3Key"])
        if "sha256:" + hashlib.sha256(raw).hexdigest() != pointer["resultChecksum"]:
            return 400, {"code": "VALIDATION_ERROR"}  # 23.3
        parsed = parse_contract("PlanningProposal", load_json(raw))
        if not parsed.ok:
            return 400, {"code": "VALIDATION_ERROR"}
        proposal = to_wire(parsed.value)
        candidate = next(
            (c for c in proposal["candidates"] if c["candidateId"] == candidate_id), None
        )
        if candidate is None:
            return 404, {"code": "NOT_FOUND"}  # 23.2, same body
        scenario = pointer["scenarioId"]
        if self.heads.get(scenario) != body["expectedHeadVersionId"]:
            return 409, {"code": "VERSION_CONFLICT"}  # 23.8
        source = proposal["sourceScenarioVersionId"]
        merged = [
            op if isinstance(op, dict) else to_wire(op)
            for op in merge_candidate_operations(
                self.source_operations.get((scenario, source), []), candidate["operations"]
            )
        ]
        self.validated.append(merged)
        issues = self.validator(proposal["baseNetworkRevisionId"], merged)
        # The engine reports severity "ERROR" or "WARNING"; anything but a warning blocks.
        errors = [i for i in issues if str(i.get("severity", "ERROR")).upper() != "WARNING"]
        if errors:
            return 400, {"code": "VALIDATION_ERROR", "issues": [i["code"] for i in errors]}
        version_id = f"v{len(self.versions) + 2:06d}"  # v000001 is the fixture baseline
        version = {
            "versionId": version_id,
            "scenarioId": scenario,
            "parentVersionId": source,
            "operations": merged,
            "operationCount": len(merged),
            "createdBy": {
                "kind": "AI_APPROVED",
                "userId": sub,
                "proposalId": proposal_id,
                "candidateId": candidate_id,
            },
        }
        self.versions.append(version)
        self.heads[scenario] = version_id
        return 201, {"versionId": version_id, "parentVersionId": source}


def engine_validator(index: Mapping[str, Any], roads: Mapping[str, Any]) -> Validator:
    """Mechanical validation through the REAL ``validatePatchSet`` of the scenario engine."""
    from simtj_planning_agent.testing.engine_bridge import run_engine

    def validate(network_revision_id: str, operations: Sequence[dict[str, Any]]) -> list[dict]:
        patch_set = {
            "schemaVersion": "1.0.0",
            "baseNetworkRevisionId": network_revision_id,
            "operations": list(operations),
        }
        result = run_engine(dict(index), dict(roads), [patch_set])
        assert result["ok"], result
        validation = result["validations"][0]
        return [] if validation["valid"] else list(validation["issues"])

    return validate
