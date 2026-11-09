"""Python Transition_Function (design "Transition_Function", requirements 8.1 to 8.4, 9.6).

The twin of ``services/simulation/src/lifecycle/transition.ts``. The pure half
(``plan_transition``, ``classify_condition_failure``) is driven by ``RUN_TRANSITIONS`` from
``simtj_contracts`` and read against the shared ``transition-cases.json`` fixture, so the two
implementations cannot drift. The adapter half runs the same expressions over boto3
``update_item`` and ``transact_write_items``.

The runner only ever calls ``QUEUED -> PREPARING`` and ``PREPARING -> RUNNING``, but the full
table is implemented for parity. Only the Run_Finalizer writes ``SUCCEEDED``.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, Final, Literal, Protocol

from boto3.dynamodb.types import TypeDeserializer, TypeSerializer
from botocore.exceptions import ClientError
from simtj_contracts._generated.constants import RUN_TRANSITIONS

from simtj_runner.events import EventError, completed_event, publish_safely, stage_event
from simtj_runner.logging import JsonLogger
from simtj_runner.messages import sanitize_failure_message
from simtj_runner.ports import EventSink

TERMINAL_STATUSES: Final[frozenset[str]] = frozenset({"SUCCEEDED", "FAILED", "CANCELLED"})
NON_TERMINAL_STATUSES: Final[frozenset[str]] = frozenset(
    {"CREATED", "VALIDATING", "QUEUED", "PREPARING", "RUNNING", "FINALIZING"}
)
ACTIVE_RUNS_KEY: Final[dict[str, str]] = {"PK": "LIMITS", "SK": "ACTIVE_RUNS"}
# Attributes the table adds around the Run contract fields.
STORAGE_ATTRIBUTES: Final[frozenset[str]] = frozenset(
    {"PK", "SK", "GSI1PK", "GSI1SK", "ProjectItemsPK"}
)

# Fields a transition may set, by target status (RF-07), as in the TypeScript ``allowedFields``:
# the two ARNs with any status, ``measurements`` with a terminal one, ``resultManifestS3Key`` and
# ``runFingerprint`` only with SUCCEEDED and ``failure`` only with FAILED.
ANY_STATUS_FIELDS: Final[frozenset[str]] = frozenset({"executionArn", "ecsTaskArn"})


def allowed_set_fields(to_status: str) -> frozenset[str]:
    allowed = set(ANY_STATUS_FIELDS)
    if to_status == "SUCCEEDED":
        allowed |= {"resultManifestS3Key", "runFingerprint"}
    if to_status == "FAILED":
        allowed.add("failure")
    if to_status in TERMINAL_STATUSES:
        allowed.add("measurements")
    return frozenset(allowed)


def run_key(run_id: str) -> dict[str, str]:
    return {"PK": f"RUN#{run_id}", "SK": "META"}


@dataclass(frozen=True)
class TransitionRequest:
    run_id: str
    from_status: str
    to_status: str
    correlation_id: str
    set: Mapping[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class UpdatePlan:
    key: Mapping[str, str]
    set: Mapping[str, Any]
    condition: Mapping[str, str]


@dataclass(frozen=True)
class TransitionPlan:
    update: UpdatePlan
    decrement_active: bool


@dataclass(frozen=True)
class Planned:
    plan: TransitionPlan


@dataclass(frozen=True)
class Refused:
    reason: Literal["NOT_IN_TABLE", "FIELD_NOT_ALLOWED"]


def plan_transition(req: TransitionRequest, now_iso: str) -> Planned | Refused:
    """Pure. Refuses a pair outside ``RUN_TRANSITIONS`` (8.1) and a ``set`` field that does not
    belong to the target status (RF-07). Always sets ``updatedAt`` (8.2); decrements the
    active-run counter iff the target is terminal."""
    if (req.from_status, req.to_status) not in RUN_TRANSITIONS:
        return Refused("NOT_IN_TABLE")
    allowed = allowed_set_fields(req.to_status)
    if any(name not in allowed for name in req.set):
        return Refused("FIELD_NOT_ALLOWED")
    values: dict[str, Any] = {"status": req.to_status, "updatedAt": now_iso}
    values.update(req.set)
    return Planned(
        TransitionPlan(
            update=UpdatePlan(
                key=run_key(req.run_id), set=values, condition={"status": req.from_status}
            ),
            decrement_active=req.to_status in TERMINAL_STATUSES,
        )
    )


def classify_condition_failure(
    stored: str | None, req: TransitionRequest
) -> Literal["ALREADY_APPLIED", "REJECTED"]:
    """``ALREADY_APPLIED`` when the stored status already equals the target (8.3), else
    ``REJECTED`` (8.4)."""
    return "ALREADY_APPLIED" if stored == req.to_status else "REJECTED"


# --- DynamoDB execution -------------------------------------------------------------------

_SERIALIZER = TypeSerializer()
_DESERIALIZER = TypeDeserializer()


def _to_dynamo(value: Any) -> Any:
    """DynamoDB numbers are Decimal: floats are converted through their shortest repr."""
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, float):
        return Decimal(repr(value))
    if isinstance(value, Mapping):
        return {k: _to_dynamo(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_to_dynamo(v) for v in value]
    return value


def _from_dynamo(value: Any) -> Any:
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, Mapping):
        return {k: _from_dynamo(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_from_dynamo(v) for v in value]
    return value


def serialize_item(item: Mapping[str, Any]) -> dict[str, Any]:
    return {k: _SERIALIZER.serialize(_to_dynamo(v)) for k, v in item.items()}


def deserialize_item(item: Mapping[str, Any]) -> dict[str, Any]:
    return {k: _from_dynamo(_DESERIALIZER.deserialize(v)) for k, v in item.items()}


def item_to_run(item: Mapping[str, Any]) -> dict[str, Any]:
    """The Run contract fields of a stored item (storage keys removed)."""
    return {k: v for k, v in item.items() if k not in STORAGE_ATTRIBUTES}


class DynamoClient(Protocol):
    """The boto3 low-level DynamoDB client calls the Transition_Function uses."""

    def update_item(self, **kwargs: Any) -> Any: ...
    def transact_write_items(self, **kwargs: Any) -> Any: ...
    def get_item(self, **kwargs: Any) -> Any: ...


def _update_parts(plan: UpdatePlan) -> dict[str, Any]:
    names = {"#status": "status"}
    values: dict[str, Any] = {":from": plan.condition["status"]}
    assignments: list[str] = []
    for index, (name, value) in enumerate(plan.set.items()):
        names[f"#f{index}"] = name
        values[f":v{index}"] = value
        assignments.append(f"#f{index} = :v{index}")
    return {
        "Key": serialize_item(plan.key),
        "UpdateExpression": "SET " + ", ".join(assignments),
        "ConditionExpression": "#status = :from",
        "ExpressionAttributeNames": names,
        "ExpressionAttributeValues": serialize_item(values),
        "ReturnValuesOnConditionCheckFailure": "ALL_OLD",
    }


@dataclass(frozen=True)
class Applied:
    run: Mapping[str, Any]


@dataclass(frozen=True)
class AlreadyApplied:
    run: Mapping[str, Any]


@dataclass(frozen=True)
class Rejected:
    stored: str | None


TransitionOutcome = Applied | AlreadyApplied | Rejected


class TransitionRefused(ValueError):
    """The request is outside ``RUN_TRANSITIONS`` or sets a field its target does not allow."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def read_run(client: DynamoClient, table: str, run_id: str) -> dict[str, Any] | None:
    response = client.get_item(
        TableName=table, Key=serialize_item(run_key(run_id)), ConsistentRead=True
    )
    item = response.get("Item")
    return deserialize_item(item) if item else None


def _stored_status_of_failure(
    client: DynamoClient, table: str, req: TransitionRequest, item: Mapping[str, Any] | None
) -> dict[str, Any] | None:
    if item is not None:
        return deserialize_item(item)
    return read_run(client, table, req.run_id)  # a cancelled transaction: read once, consistent


def apply_transition(
    client: DynamoClient, table: str, req: TransitionRequest, now_iso: str
) -> TransitionOutcome:
    """One conditional ``UpdateItem`` (non-terminal target) or one ``TransactWriteItems`` that
    adds the ``ACTIVE_RUNS`` decrement (terminal target). No events, no logging."""
    planned = plan_transition(req, now_iso)
    if isinstance(planned, Refused):
        raise TransitionRefused(planned.reason)
    plan = planned.plan
    parts = _update_parts(plan.update)
    try:
        if not plan.decrement_active:
            response = client.update_item(TableName=table, ReturnValues="ALL_NEW", **parts)
            return Applied(deserialize_item(response["Attributes"]))
        client.transact_write_items(
            TransactItems=[
                {"Update": {"TableName": table, **parts}},
                {
                    "Update": {
                        "TableName": table,
                        "Key": serialize_item(ACTIVE_RUNS_KEY),
                        "UpdateExpression": "ADD activeRuns :minusOne",
                        "ExpressionAttributeValues": serialize_item({":minusOne": -1}),
                    }
                },
            ]
        )
        run = read_run(client, table, req.run_id)
        return Applied(run if run is not None else {})
    except ClientError as error:
        code = error.response.get("Error", {}).get("Code")
        if code == "ConditionalCheckFailedException":
            stored_item = _stored_status_of_failure(client, table, req, error.response.get("Item"))
        elif code == "TransactionCanceledException":
            reasons = error.response.get("CancellationReasons") or []
            first = reasons[0] if reasons else {}
            if first.get("Code") != "ConditionalCheckFailed":
                raise  # throttling or a conflict: infrastructure, not a status decision
            stored_item = _stored_status_of_failure(client, table, req, first.get("Item"))
        else:
            raise
        stored = stored_item.get("status") if stored_item else None
        if classify_condition_failure(stored, req) == "ALREADY_APPLIED" and stored_item:
            return AlreadyApplied(stored_item)
        return Rejected(stored)


def _with_sanitized_failure(req: TransitionRequest) -> TransitionRequest:
    failure = req.set.get("failure")
    if not isinstance(failure, Mapping):
        return req
    message = sanitize_failure_message(str(failure.get("message", "")))
    return TransitionRequest(
        run_id=req.run_id,
        from_status=req.from_status,
        to_status=req.to_status,
        correlation_id=req.correlation_id,
        set={**req.set, "failure": {**failure, "message": message}},
    )


def transition(
    *,
    client: DynamoClient,
    table: str,
    now_iso: Callable[[], str],
    events: EventSink,
    log: JsonLogger,
    req: TransitionRequest,
) -> TransitionOutcome:
    """Apply ``req`` and publish its events.

    ``APPLIED`` publishes one ``run.stage`` event, plus ``run.completed`` when the target is
    terminal (4.1, 4.3). ``ALREADY_APPLIED`` publishes nothing (8.3). ``REJECTED`` logs the run
    ID, both statuses and the correlation ID and leaves the item unchanged (8.4).
    """
    now = now_iso()
    req = _with_sanitized_failure(req)
    outcome = apply_transition(client, table, req, now)
    if isinstance(outcome, Rejected):
        fields: dict[str, Any] = {
            "runId": req.run_id,
            "toStatus": req.to_status,
            "correlationId": req.correlation_id,
        }
        if outcome.stored is not None:
            fields["status"] = outcome.stored
        log.log("WARNING", "runner.transition.rejected", fromStatus=req.from_status, **fields)
        return outcome
    if isinstance(outcome, AlreadyApplied):
        return outcome
    project_id = str(outcome.run.get("projectId", ""))
    events_to_publish: list[dict[str, Any]] = []
    try:
        events_to_publish.append(
            stage_event(
                run_id=req.run_id,
                correlation_id=req.correlation_id,
                from_status=req.from_status,
                to_status=req.to_status,
                occurred_at=now,
            )
        )
        if req.to_status in TERMINAL_STATUSES:
            failure = req.set.get("failure")
            category = failure.get("category") if isinstance(failure, Mapping) else None
            events_to_publish.append(
                completed_event(
                    run_id=req.run_id,
                    correlation_id=req.correlation_id,
                    status=req.to_status,
                    occurred_at=now,
                    result_manifest_s3_key=req.set.get("resultManifestS3Key"),
                    failure_category=category,
                )
            )
    except EventError:
        # The status write stands: DynamoDB, not MQTT, decides run state (4.7). A terminal
        # transition that lacks the fields its completed event needs publishes what it can.
        log.log(
            "ERROR",
            "runner.publish.failed",
            runId=req.run_id,
            correlationId=req.correlation_id,
            outcome="EVENT_INVALID",
        )
    for event in events_to_publish:
        publish_safely(
            events,
            event,
            project_id=project_id,
            log=log,
            run_id=req.run_id,
            correlation_id=req.correlation_id,
        )
    return outcome
