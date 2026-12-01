"""Shared test support for toolset tests: a Fixture_Api world and a bound toolset (FIXTURE)."""

from typing import Any

import httpx

from simtj_evaluation_agent.agent.untrusted import unwrap_untrusted
from simtj_evaluation_agent.evidence import EvidenceReader
from simtj_evaluation_agent.testing.fixture_api import FixtureApi, load_case
from simtj_evaluation_agent.testing.harness import FAKE_REGION, TOKEN
from simtj_evaluation_agent.tools.ledger import ToolLedger
from simtj_evaluation_agent.tools.toolset import BoundScope, EvaluationToolset

NONCE = "0123456789abcdef0123456789abcdef"
CORRELATION = "11111111-2222-3333-4444-555555555555"


def build(client: httpx.Client, base_url: str = "https://api.fixture.test") -> EvaluationToolset:
    case = load_case("comparable")
    scope = BoundScope(
        case["comparison"]["projectId"], case["comparison"]["comparisonId"], CORRELATION
    )
    reader = EvidenceReader(base_url, TOKEN, CORRELATION, client=client, region=FAKE_REGION)
    return EvaluationToolset(scope, reader, ToolLedger(), NONCE)


def fixture_world() -> tuple[FixtureApi, EvaluationToolset]:
    api = FixtureApi(load_case("comparable"), region=FAKE_REGION)
    api.grant(TOKEN, "simtj-scenario-admin", api.case["comparison"]["projectId"])
    return api, build(api.client())


def payload_of(result: dict[str, Any]) -> Any:
    return unwrap_untrusted(result["content"][0]["text"], NONCE)[1]


def allowed_paths(case: dict[str, Any]) -> set[str]:
    """Every path a correctly scoped toolset may read, derived only from the bound comparison."""
    comparison = case["comparison"]
    paths = {f"/comparisons/{comparison['comparisonId']}"}
    for entry in comparison["provenance"]:
        paths |= {
            f"/runs/{entry['runId']}",
            f"/runs/{entry['runId']}/results",
            f"/projects/{comparison['projectId']}/scenarios/{entry['scenarioId']}"
            f"/versions/{entry['scenarioVersionId']}/artifacts/interventions",
            f"/patch-sets/{entry['scenarioVersionId']}.json",
            # Place names (3a.1): the scenario of the provenance, then the roads of the revision.
            f"/projects/{comparison['projectId']}/scenarios/{entry['scenarioId']}",
            f"/projects/{comparison['projectId']}/areas/area-zonario01"
            f"/revisions/{entry['networkRevisionId']}/artifacts/roads",
            f"/roads/{entry['networkRevisionId']}.json",
        }
    paths |= {f"/{r['manifest']['metricsKey']}" for r in case["runs"].values()}
    return paths
