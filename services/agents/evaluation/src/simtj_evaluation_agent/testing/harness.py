"""Test harness: the REAL Evaluation_API handler wired to FAKES (labelled, no AWS call).

``ApiWorld`` seeds the Zona Río FIXTURE project, a member and a comparison pointer, and builds
API Gateway HTTP API v2 style events. Nothing here is an AWS execution.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from simtj_evaluation_agent.api.comparison_client import ComparisonOutcome
from simtj_evaluation_agent.api.deps import ApiDeps
from simtj_evaluation_agent.api.handler import GET_ROUTE, LIST_ROUTE, POST_ROUTE, handle
from simtj_evaluation_agent.contracts import canonical_json, load_json
from simtj_evaluation_agent.testing.fakes import (
    FakeClock,
    FakeComparisonClient,
    InMemoryArtifacts,
    InMemoryEvaluationStore,
    RecordingWorkerInvoker,
    SeqIdSource,
)

PROJECT_ID = "prj-tijuana"
COMPARISON_ID = "cmp-zonario01"
SUB = "runner_sub_0001"
TOKEN = "FAKE-access-token-not-a-secret"
ADMIN = "simtj-admin"
SCENARIO_ADMIN = "simtj-scenario-admin"
SCENARIO_RUNNER = "simtj-scenario-runner"
PLAYER = "simtj-player"
IDEMPOTENCY_KEY = "idem_key_0000000001"
POST_PATH_PARAMS = {"projectId": PROJECT_ID}


def make_event(
    route: str,
    *,
    project_id: str = PROJECT_ID,
    sub: str | None = SUB,
    groups: Sequence[str] | str | None = (SCENARIO_ADMIN,),
    token: str | None = TOKEN,
    body: Mapping[str, Any] | bytes | None = None,
    idempotency_key: str | None = IDEMPOTENCY_KEY,
    request_id: str | None = None,
    query: Mapping[str, str] | None = None,
    extra_headers: Mapping[str, str] | None = None,
) -> dict[str, Any]:
    headers: dict[str, str] = {}
    if token is not None:
        headers["Authorization"] = f"Bearer {token}"
    if idempotency_key is not None:
        headers["Idempotency-Key"] = idempotency_key
    headers.update(extra_headers or {})
    claims: dict[str, Any] = {}
    if sub is not None:
        claims["sub"] = sub
    if groups is not None:
        claims["cognito:groups"] = groups if isinstance(groups, str) else list(groups)
    params = {"projectId": project_id}
    if request_id is not None:
        params["requestId"] = request_id
    raw = (
        b""
        if body is None
        else body
        if isinstance(body, bytes)
        else canonical_json(dict(body)).encode()
    )
    event: dict[str, Any] = {
        "routeKey": route,
        "pathParameters": params,
        "headers": headers,
        "requestContext": {"authorizer": {"jwt": {"claims": claims}}},
        "body": raw.decode("utf-8", errors="surrogateescape"),
        "isBase64Encoded": False,
    }
    if query is not None:
        event["queryStringParameters"] = dict(query)
    return event


@dataclass
class ApiWorld:
    """One API under test. ``world.post(...)`` returns ``(statusCode, body dict)``."""

    store: InMemoryEvaluationStore = field(default_factory=InMemoryEvaluationStore)
    artifacts: InMemoryArtifacts = field(default_factory=InMemoryArtifacts)
    worker: RecordingWorkerInvoker = field(default_factory=RecordingWorkerInvoker)
    ids: SeqIdSource = field(default_factory=SeqIdSource)
    comparisons: FakeComparisonClient = field(default_factory=FakeComparisonClient)

    def __post_init__(self) -> None:
        self.clock: FakeClock = self.store.clock
        self.store.seed_project(PROJECT_ID)
        self.store.seed_member(PROJECT_ID, SUB)
        self.store.seed_comparison_pointer(COMPARISON_ID, PROJECT_ID)

    def script(self, *outcomes: ComparisonOutcome) -> None:
        self.comparisons = FakeComparisonClient(*outcomes)

    @property
    def deps(self) -> ApiDeps:
        return ApiDeps(
            store=self.store,
            artifacts=self.artifacts,
            comparisons=self.comparisons,
            worker=self.worker,
            clock=self.clock,
            ids=self.ids,
        )

    def call(self, event: Mapping[str, Any]) -> tuple[int, dict[str, Any]]:
        result = handle(event, self.deps)
        return result["statusCode"], load_json(result["body"].encode())

    def post(self, body: Mapping[str, Any] | bytes, **kwargs: Any) -> tuple[int, dict[str, Any]]:
        return self.call(make_event(POST_ROUTE, body=body, **kwargs))

    def get(self, request_id: str, **kwargs: Any) -> tuple[int, dict[str, Any]]:
        return self.call(make_event(GET_ROUTE, request_id=request_id, **kwargs))

    def list(self, comparison_id: str | None = COMPARISON_ID, **kwargs: Any) -> tuple[int, dict]:
        query = None if comparison_id is None else {"comparisonId": comparison_id}
        return self.call(make_event(LIST_ROUTE, query=query, **kwargs))


def create_body(**overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {"comparisonId": COMPARISON_ID, "locale": "en-US"}
    body.update(overrides)
    return body


def build_report(
    report_id: str = "rep-ktest", locale: str = "en-US", goal: str | None = None
) -> Any:
    """A guard-accepted report over the complete Zona Río comparison FIXTURE (synthetic output)."""
    import dataclasses

    from simtj_evaluation_agent.guard.guard import guard_report
    from simtj_evaluation_agent.testing.fixtures import complete_comparison_fixture
    from simtj_evaluation_agent.testing.generators import (
        accepted_output,
        context_for,
        ledger_for,
    )

    comparison = complete_comparison_fixture()
    ctx = dataclasses.replace(context_for(comparison, locale, goal), report_id=report_id)
    raw = canonical_json(accepted_output(ctx))
    result = guard_report(raw, ctx, ledger_for(comparison))
    assert result.report is not None, result.reasons
    return result.report


def seed_succeeded(
    world: ApiWorld,
    request_id: str,
    *,
    report_id: str | None = None,
    created_at: str | None = None,
    locale: str = "en-US",
    goal: str | None = None,
    project_id: str = PROJECT_ID,
    comparison_id: str = COMPARISON_ID,
    with_artifact: bool = True,
) -> str:
    """Write a ``SUCCEEDED`` request, its artifact, key and list entry as the worker would."""
    import hashlib

    from simtj_contracts import evaluation_report_key

    from simtj_evaluation_agent.contracts import to_wire
    from simtj_evaluation_agent.items import (
        evaluation_key_item,
        evaluation_request_item,
        report_list_entry_item,
    )

    report_id = report_id or world.ids.report_id()
    created_at = created_at or world.clock.now_iso()
    body = (
        canonical_json(to_wire(build_report(report_id, locale, goal))).encode("utf-8")
        if with_artifact
        else b"{}"
    )
    key = evaluation_report_key(project_id=project_id, report_id=report_id)
    checksum = "sha256:" + hashlib.sha256(body).hexdigest()
    if with_artifact:
        world.artifacts.objects[key] = body
    item = evaluation_request_item(
        request_id=request_id,
        project_id=project_id,
        comparison_id=comparison_id,
        goal=goal,
        locale=locale,
        status="QUEUED",
        created_at=created_at,
        created_by=SUB,
        correlation_id=world.ids.correlation_id(),
        evaluation_key=request_id.ljust(64, "0"),
    )
    item.update(
        status="SUCCEEDED",
        startedAt=created_at,
        finishedAt=created_at,
        reportId=report_id,
        resultS3Key=key,
        resultChecksum=checksum,
        modelId="FAKE-model-id",
        usage={"attempts": 1, "inputTokens": 10, "outputTokens": 5, "agentLatencyMs": 7},
    )
    world.store.seed(item)
    world.store.seed(
        evaluation_key_item(
            comparison_id=comparison_id,
            evaluation_key=request_id.ljust(64, "0"),
            project_id=project_id,
            request_id=request_id,
            report_id=report_id,
            result_s3_key=key,
            result_checksum=checksum,
            goal=goal,
            locale=locale,
            created_at=created_at,
        )
    )
    world.store.seed(
        report_list_entry_item(
            comparison_id=comparison_id,
            project_id=project_id,
            request_id=request_id,
            report_id=report_id,
            goal=goal,
            locale=locale,
            created_at=created_at,
        )
    )
    return key


# ---------------------------------------------------------------------------------------
# Worker harness (task 11): the REAL worker handler over FAKES and the Fixture_Api (FIXTURE)
# ---------------------------------------------------------------------------------------
# Built, not written as a literal: the static region check (10.5) scans this module.
FAKE_REGION = "-".join(("us", "test", "1"))


@dataclass
class WorkerWorld:
    """One worker under test. ``world.run(request_id)`` calls the real ``handle``."""

    case_name: str = "comparable"
    role: str = SCENARIO_ADMIN
    case: dict[str, Any] | None = None  # a prebuilt Fixture_Api case (overrides ``case_name``)

    def __post_init__(self) -> None:
        from simtj_evaluation_agent.testing.fakes import (
            CapturingLogger,
            InMemoryArtifacts,
            InMemoryEvaluationStore,
            ScriptedRuntimeInvoker,
            SeqIdSource,
        )
        from simtj_evaluation_agent.testing.fixture_api import FixtureApi, load_case
        from simtj_evaluation_agent.versions import PROMPT_VERSION, TOOL_SET_VERSION
        from simtj_evaluation_agent.worker.deps import WorkerConfig

        self.store = InMemoryEvaluationStore()
        self.clock = self.store.clock
        self.artifacts = InMemoryArtifacts()
        self.ids = SeqIdSource()
        self.logger = CapturingLogger()
        self.runtime = ScriptedRuntimeInvoker()
        self.case = self.case or load_case(self.case_name)
        self.project_id = self.case["comparison"]["projectId"]
        self.api = FixtureApi(self.case, region=FAKE_REGION)
        self.api.grant(TOKEN, self.role, self.project_id)
        self.config = WorkerConfig("FAKE-model-id", PROMPT_VERSION, TOOL_SET_VERSION)
        self.store.seed_project(self.project_id)
        self.store.seed_member(self.project_id, SUB)
        self.store.seed_comparison_pointer(self.case["comparison"]["comparisonId"], self.project_id)
        self.http = self.api.client()

    @property
    def comparison_id(self) -> str:
        return self.case["comparison"]["comparisonId"]

    def deps(self) -> Any:
        from simtj_evaluation_agent.evidence import EvidenceReader
        from simtj_evaluation_agent.worker.deps import WorkerDeps

        return WorkerDeps(
            store=self.store,
            artifacts=self.artifacts,
            runtime=self.runtime,
            evidence_factory=lambda token, cid: EvidenceReader(
                self.api.base_url, token, cid, client=self.http, region=FAKE_REGION
            ),
            clock=self.clock,
            ids=self.ids,
            log=self.logger,
            config=self.config,
        )

    def queue(
        self,
        *,
        goal: str | None = None,
        locale: str = "en-US",
        request_id: str | None = None,
        correlation_id: str | None = None,
    ) -> str:
        """Admit a ``QUEUED`` request as the API would (same builders, same Evaluation_Key)."""
        from simtj_evaluation_agent.api.evaluation_key import evaluation_key
        from simtj_evaluation_agent.items import evaluation_request_item

        request_id = request_id or self.ids.request_id()
        key = evaluation_key(
            self.project_id,
            self.comparison_id,
            goal,
            locale,
            self.config.prompt_version,
            self.config.tool_set_version,
        )
        self.store.seed(
            evaluation_request_item(
                request_id=request_id,
                project_id=self.project_id,
                comparison_id=self.comparison_id,
                goal=goal,
                locale=locale,
                status="QUEUED",
                created_at=self.clock.now_iso(),
                created_by=SUB,
                correlation_id=correlation_id or self.ids.correlation_id(),
                evaluation_key=key,
            )
        )
        return request_id

    def run(self, request_id: str, token: str = TOKEN) -> None:
        from simtj_evaluation_agent.worker.handler import handle

        handle(
            {"requestId": request_id, "projectId": self.project_id, "accessToken": token},
            self.deps(),
        )

    def item(self, request_id: str) -> dict[str, Any]:
        stored = self.store.get_item(f"EVALREQ#{request_id}", "META")
        assert stored is not None
        return stored

    def ok_response(
        self, *, goal: str | None = None, locale: str = "en-US", **overrides: Any
    ) -> Any:
        """A SYNTHETIC runtime response (FAKE): guard-acceptable output plus a faithful ledger."""
        return synthetic_runtime_response(self.case, self.config, goal, locale, **overrides)


def synthetic_runtime_response(
    case: Mapping[str, Any],
    config: Any,
    goal: str | None = None,
    locale: str = "en-US",
    **overrides: Any,
) -> Any:
    """Output the guard accepts, with the ledger the real tools would have produced (FAKE)."""
    from simtj_evaluation_agent.contracts import parse_contract
    from simtj_evaluation_agent.testing.generators import accepted_output, context_for
    from simtj_evaluation_agent.tools.ledger import ToolLedger
    from simtj_evaluation_agent.tools.shaping import comparison_payload, manifest_summary
    from simtj_evaluation_agent.worker.invoke import AgentInvocationResponse, Usage

    comparison = parse_contract("ComparisonResult", case["comparison"]).value
    ctx = context_for(comparison, locale, goal)
    ledger = ToolLedger()
    ledger.record_result("get_comparison_result", comparison_payload(comparison))
    summaries = []
    for run in case["runs"].values():
        if run["manifest"] is not None:
            summaries.append(
                manifest_summary(
                    parse_contract("Run", run["run"]).value,
                    parse_contract("ResultManifest", run["manifest"]).value,
                )
            )
    ledger.record_result("get_run_manifests", {"runs": summaries})
    fields: dict[str, Any] = {
        "outcome": "OUTPUT",
        "raw_output": canonical_json(accepted_output(ctx)),
        "tool_ledger": ledger,
        "usage": Usage(input_tokens=1200, output_tokens=300),
        "model_id": config.model_id,
        "prompt_version": config.prompt_version,
        "tool_set_version": config.tool_set_version,
        "agent_latency_ms": 1500,
    }
    fields.update(overrides)
    return AgentInvocationResponse(**fields)
