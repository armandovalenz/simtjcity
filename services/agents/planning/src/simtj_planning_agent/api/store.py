"""DynamoDB items and the boto3 adapters of the Planning_API and Planning_Worker.

The first half is pure: item builders for the Planning_Request, the Proposal_Pointer, the
Idempotency_Record and the daily counter, plus DynamoDB item sizing. No note, prompt, model
text or token is ever an attribute (A-07, 10.5). Every project-owned item carries
``ProjectItemsPK`` (PA-20). The second half holds the thin boto3 classes behind the ports of
``ports.py``. Clients are created by the handlers without a region literal.
"""

import json
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any, Final

from simtj_contracts import (
    PROJECT_ITEMS_PK_ATTRIBUTE,
    ai_result_key,
    project_items_partition_value,
)
from simtj_contracts.canonical_json import canonical_json

from simtj_planning_agent.api.models import PlanningRequestItem
from simtj_planning_agent.api.rate_limit import (
    COUNTER_CONDITION_EXPRESSION,
    counter_expires_at,
    counter_key,
)
from simtj_planning_agent.ports import (
    NOT_EXISTS,
    PROJECT_NOT_DELETING,
    ArtifactExists,
    ArtifactMissing,
    ArtifactWriteFailed,
    Check,
    Cond,
    ConditionFailed,
    LimitsUnavailable,
    Put,
    StoreUnavailable,
    TransactionCancelled,
    Update,
    WorkerInvokeFailed,
    WriteEntry,
)

PROJECT_ITEMS_ATTRIBUTE: Final = PROJECT_ITEMS_PK_ATTRIBUTE
LIMIT_PARAMETER_NAME: Final = "maxAiRequestsPerUserPerDay"
KEY_ATTRIBUTES: Final = ("PK", "SK", PROJECT_ITEMS_ATTRIBUTE)


def iso(moment: datetime) -> str:
    """UTC millisecond timestamp ``yyyy-mm-ddThh:mm:ss.mmmZ`` (the contract's form)."""
    utc = moment.astimezone(UTC)
    return utc.strftime("%Y-%m-%dT%H:%M:%S.") + f"{utc.microsecond // 1000:03d}Z"


# --------------------------------------------------------------------------- pure builders


def request_key(request_id: str) -> dict[str, str]:
    return {"PK": f"PLANREQ#{request_id}", "SK": "META"}


def planning_request_item(
    *,
    request_id: str,
    project_id: str,
    area_id: str,
    scenario_id: str,
    source_scenario_version_id: str,
    base_network_revision_id: str,
    demand_revision_id: str,
    goal: str,
    locale: str,
    created_at: datetime,
    created_by: str,
    correlation_id: str,
    caller_role: str,
) -> dict[str, Any]:
    """The ``QUEUED`` Planning_Request written at admission (1.6, PA-20)."""
    return {
        **request_key(request_id),
        "requestId": request_id,
        "projectId": project_id,
        "areaId": area_id,
        "scenarioId": scenario_id,
        "sourceScenarioVersionId": source_scenario_version_id,
        "baseNetworkRevisionId": base_network_revision_id,
        "demandRevisionId": demand_revision_id,
        "goal": goal,
        "locale": locale,
        "status": "QUEUED",
        "createdAt": iso(created_at),
        "attempt": 0,
        "createdBy": created_by,  # audit only, grants nothing (1.13)
        "callerRole": caller_role,  # audit and the 7.1 log line only, grants nothing
        "correlationId": correlation_id,
        PROJECT_ITEMS_ATTRIBUTE: project_items_partition_value(project_id=project_id),
    }


def proposal_pointer_item(
    *,
    proposal_id: str,
    project_id: str,
    scenario_id: str,
    request_id: str,
    result_s3_key: str,
    result_checksum: str,
) -> dict[str, Any]:
    """The Proposal_Pointer the Approval_Endpoint reads (PA-4)."""
    return {
        "PK": f"PROPOSAL#{proposal_id}",
        "SK": "META",
        "proposalId": proposal_id,
        "projectId": project_id,
        "scenarioId": scenario_id,
        "requestId": request_id,
        "resultS3Key": result_s3_key,
        "resultChecksum": result_checksum,
        PROJECT_ITEMS_ATTRIBUTE: project_items_partition_value(project_id=project_id),
    }


def idempotency_key(sub: str, key: str) -> dict[str, str]:
    return {"PK": f"IDEMP#{sub}", "SK": f"KEY#{key}"}


def idempotency_record_item(
    *, sub: str, key: str, request_hash: str, status: int, body: str, expires_at: int
) -> dict[str, Any]:
    """A ``COMPLETED`` record holding the 202 body (geo item shape, 24 h TTL)."""
    return {
        **idempotency_key(sub, key),
        "state": "COMPLETED",
        "requestHash": request_hash,
        "status": status,
        "body": body,
        "expiresAt": expires_at,
    }


def rate_counter_update(sub: str, now: datetime, max_per_day: int) -> Update:
    """Increment the subject's UTC-day counter unless the limit is reached (9.1, 9.2, 9.5)."""
    assert COUNTER_CONDITION_EXPRESSION  # the condition below renders exactly this expression
    return Update(
        key=counter_key(sub, now),
        set={"expiresAt": counter_expires_at(now)},
        add={"requestCount": 1},
        condition=Cond("counter_below", value=max_per_day),
    )


def project_key(project_id: str) -> dict[str, str]:
    return {"PK": f"PROJECT#{project_id}", "SK": "META"}


def project_not_deleting_check(project_id: str) -> Check:
    """``attribute_exists(PK) AND (attribute_not_exists(deleting) OR deleting <> :true)``."""
    return Check(key=project_key(project_id), condition=PROJECT_NOT_DELETING)


def put_new(item: Mapping[str, Any]) -> Put:
    return Put(item=item, condition=NOT_EXISTS)


def strip_key_attributes(item: Mapping[str, Any]) -> dict[str, Any]:
    """Remove ``PK``, ``SK`` and ``ProjectItemsPK`` before ``parse_contract``."""
    return {k: v for k, v in item.items() if k not in KEY_ATTRIBUTES}


class CorruptItem(Exception):
    """A stored Planning_Request does not parse (500 ``INTERNAL_ERROR``, no detail)."""


def load_planning_request(item: Mapping[str, Any]) -> PlanningRequestItem:
    try:
        return PlanningRequestItem.model_validate(
            {k: v for k, v in item.items() if k not in ("PK", "SK")}
        )
    except ValueError as error:
        raise CorruptItem("planning request item is corrupt") from error


def _value_size(value: Any) -> int:
    """Size of one attribute value under the DynamoDB item size rules."""
    if value is None or isinstance(value, bool):
        return 1
    if isinstance(value, str):
        return len(value.encode("utf-8"))
    if isinstance(value, int | float | Decimal):
        return 21  # a number is at most 21 bytes
    if isinstance(value, Mapping):
        return 3 + sum(len(str(k).encode("utf-8")) + _value_size(v) + 1 for k, v in value.items())
    if isinstance(value, Sequence):
        return 3 + sum(_value_size(v) + 1 for v in value)
    raise TypeError(f"unsupported attribute type: {type(value).__name__}")


def item_size_bytes(item: Mapping[str, Any]) -> int:
    """Upper-bound DynamoDB item size: attribute names plus values (numbers at 21 bytes)."""
    return sum(len(name.encode("utf-8")) + _value_size(value) for name, value in item.items())


# --------------------------------------------------------------------------- boto3 adapters


class _Expr:
    """Accumulates ``ExpressionAttributeNames`` and ``...Values`` for one request or entry."""

    def __init__(self) -> None:
        self.names: dict[str, str] = {}
        self.values: dict[str, Any] = {}

    def name(self, attribute: str) -> str:
        placeholder = f"#n{len(self.names)}"
        self.names[placeholder] = attribute
        return placeholder

    def value(self, raw: Any) -> str:
        placeholder = f":v{len(self.values)}"
        self.values[placeholder] = _to_typed(raw)
        return placeholder


def _to_typed(value: Any) -> dict[str, Any]:
    if value is None:
        return {"NULL": True}
    if isinstance(value, bool):
        return {"BOOL": value}
    if isinstance(value, int | Decimal):
        return {"N": str(value)}
    if isinstance(value, str):
        return {"S": value}
    if isinstance(value, Mapping):
        return {"M": {str(k): _to_typed(v) for k, v in value.items()}}
    if isinstance(value, Sequence):
        return {"L": [_to_typed(v) for v in value]}
    raise TypeError(f"unsupported attribute type: {type(value).__name__}")


def _from_typed(value: Mapping[str, Any]) -> Any:
    (kind, raw), *_ = value.items()
    if kind == "S":
        return raw
    if kind == "N":
        number = Decimal(raw)
        return int(number) if number == number.to_integral_value() else number
    if kind == "BOOL":
        return raw
    if kind == "NULL":
        return None
    if kind == "M":
        return {k: _from_typed(v) for k, v in raw.items()}
    if kind == "L":
        return [_from_typed(v) for v in raw]
    raise TypeError(f"unsupported attribute type: {kind}")


def render_condition(cond: Cond, expr: _Expr) -> str:
    """The DynamoDB ``ConditionExpression`` of a structured condition."""
    pk = expr.name("PK")
    match cond.kind:
        case "not_exists":
            return f"attribute_not_exists({pk})"
        case "attr_eq":
            assert cond.attr is not None
            return f"{expr.name(cond.attr)} = {expr.value(cond.value)}"
        case "attr_in":
            assert cond.attr is not None
            name = expr.name(cond.attr)
            options = ", ".join(expr.value(v) for v in cond.value)
            return f"{name} IN ({options})"
        case "counter_below":
            count = expr.name("requestCount")
            return f"attribute_not_exists({count}) OR {count} < {expr.value(cond.value)}"
        case "not_exists_or_expired":
            return (
                f"attribute_not_exists({pk}) OR {expr.name('expiresAt')} < {expr.value(cond.value)}"
            )
        case "project_not_deleting":
            deleting = expr.name("deleting")
            true = expr.value(True)
            return (
                f"attribute_exists({pk}) AND "
                f"(attribute_not_exists({deleting}) OR {deleting} <> {true})"
            )
    raise ValueError(f"unknown condition kind: {cond.kind}")


def _key(key: Mapping[str, str]) -> dict[str, Any]:
    return {k: {"S": v} for k, v in key.items()}


def _update_expression(entry: Update, expr: _Expr) -> str:
    parts: list[str] = []
    if entry.set:
        assignments = [f"{expr.name(k)} = {expr.value(v)}" for k, v in entry.set.items()]
        parts.append("SET " + ", ".join(assignments))
    if entry.add:
        additions = [f"{expr.name(k)} {expr.value(v)}" for k, v in entry.add.items()]
        parts.append("ADD " + ", ".join(additions))
    return " ".join(parts)


def _finish(request: dict[str, Any], expr: _Expr) -> dict[str, Any]:
    if expr.names:
        request["ExpressionAttributeNames"] = expr.names
    if expr.values:
        request["ExpressionAttributeValues"] = expr.values
    return request


def _put_request(entry: Put, table: str) -> dict[str, Any]:
    expr = _Expr()
    request: dict[str, Any] = {
        "TableName": table,
        "Item": {k: _to_typed(v) for k, v in entry.item.items()},
    }
    if entry.condition is not None:
        request["ConditionExpression"] = render_condition(entry.condition, expr)
    return _finish(request, expr)


def _update_request(entry: Update, table: str) -> dict[str, Any]:
    expr = _Expr()
    request: dict[str, Any] = {"TableName": table, "Key": _key(entry.key)}
    request["UpdateExpression"] = _update_expression(entry, expr)
    if entry.condition is not None:
        request["ConditionExpression"] = render_condition(entry.condition, expr)
    return _finish(request, expr)


def _check_request(entry: Check, table: str) -> dict[str, Any]:
    expr = _Expr()
    request: dict[str, Any] = {
        "TableName": table,
        "Key": _key(entry.key),
        "ConditionExpression": render_condition(entry.condition, expr),
    }
    return _finish(request, expr)


def transact_item(entry: WriteEntry, table: str) -> dict[str, Any]:
    """One ``TransactItems`` element for a write entry."""
    if isinstance(entry, Put):
        return {"Put": _put_request(entry, table)}
    if isinstance(entry, Update):
        return {"Update": _update_request(entry, table)}
    return {"ConditionCheck": _check_request(entry, table)}


def ClientError() -> type[Exception]:  # noqa: N802 - reads like the class it returns
    """``botocore.exceptions.ClientError``, imported only when an adapter handles an error.

    The pure builders above are imported by the pure core (``api/admission``), which must not
    load botocore (module checklist; ``test_static.py`` checks it transitively).
    """
    from botocore.exceptions import ClientError as _ClientError

    return _ClientError


def _code(error: Any) -> str:
    return str(error.response.get("Error", {}).get("Code", ""))


class BotoPlanningStore:
    """``PlanningStore`` over a low-level DynamoDB client."""

    def __init__(self, client: Any, table_name: str) -> None:
        self._client = client
        self._table = table_name

    def get(self, pk: str, sk: str) -> dict[str, Any] | None:
        try:
            response = self._client.get_item(
                TableName=self._table, Key=_key({"PK": pk, "SK": sk}), ConsistentRead=True
            )
        except ClientError() as error:
            raise StoreUnavailable(_code(error)) from error
        item = response.get("Item")
        return None if item is None else {k: _from_typed(v) for k, v in item.items()}

    def put(self, entry: Put) -> None:
        try:
            self._client.put_item(**_put_request(entry, self._table))
        except ClientError() as error:
            if _code(error) == "ConditionalCheckFailedException":
                raise ConditionFailed from error
            raise StoreUnavailable(_code(error)) from error

    def update(self, entry: Update) -> None:
        try:
            self._client.update_item(**_update_request(entry, self._table))
        except ClientError() as error:
            if _code(error) == "ConditionalCheckFailedException":
                raise ConditionFailed from error
            raise StoreUnavailable(_code(error)) from error

    def transact(self, entries: Sequence[WriteEntry]) -> None:
        items = [transact_item(entry, self._table) for entry in entries]
        try:
            self._client.transact_write_items(TransactItems=items)
        except ClientError() as error:
            if _code(error) == "TransactionCanceledException":
                reasons = error.response.get("CancellationReasons", [])
                codes = [None if r.get("Code") in (None, "None") else r["Code"] for r in reasons]
                raise TransactionCancelled(codes) from error
            raise StoreUnavailable(_code(error)) from error


class S3ArtifactStore:
    """``ArtifactStore`` over an S3 client. The API only calls ``get``."""

    def __init__(self, client: Any, bucket: str) -> None:
        self._client = client
        self._bucket = bucket

    def get(self, key: str) -> bytes:
        try:
            response = self._client.get_object(Bucket=self._bucket, Key=key)
            body: bytes = response["Body"].read()
            return body
        except ClientError() as error:
            if _code(error) in ("NoSuchKey", "404"):
                raise ArtifactMissing from error
            raise ArtifactWriteFailed(_code(error)) from error

    def put_if_absent(self, key: str, body: bytes) -> None:
        try:
            self._client.put_object(
                Bucket=self._bucket,
                Key=key,
                Body=body,
                ContentType="application/json",
                IfNoneMatch="*",
            )
        except ClientError() as error:
            if _code(error) in ("PreconditionFailed", "412"):
                raise ArtifactExists from error
            raise ArtifactWriteFailed(_code(error)) from error

    def delete(self, key: str) -> None:
        try:
            self._client.delete_object(Bucket=self._bucket, Key=key)
        except ClientError() as error:
            raise ArtifactWriteFailed(_code(error)) from error


class SsmLimitsReader:
    """Reads ``maxAiRequestsPerUserPerDay`` under ``LIMITS_PARAMETER_PREFIX`` (9.1, 9.4)."""

    def __init__(self, client: Any, prefix: str) -> None:
        self._client = client
        self._name = f"{prefix.rstrip('/')}/{LIMIT_PARAMETER_NAME}"

    def max_ai_requests_per_user_per_day(self) -> int:
        try:
            response = self._client.get_parameter(Name=self._name)
            raw = response["Parameter"]["Value"]
        except (ClientError(), KeyError) as error:
            raise LimitsUnavailable("limit parameter unreadable") from error
        if not isinstance(raw, str) or not raw.strip().isdecimal():
            raise LimitsUnavailable("limit parameter is not a number")
        value = int(raw.strip())
        if value < 1:
            raise LimitsUnavailable("limit parameter is not positive")
        return value


class LambdaWorkerInvoker:
    """Asynchronous (``Event``) invocation of the Planning_Worker."""

    def __init__(self, client: Any, function_name: str) -> None:
        self._client = client
        self._function = function_name

    def invoke_async(self, event: Mapping[str, Any]) -> None:
        payload = json.dumps(dict(event), separators=(",", ":")).encode("utf-8")
        try:
            response = self._client.invoke(
                FunctionName=self._function, InvocationType="Event", Payload=payload
            )
        except ClientError() as error:
            raise WorkerInvokeFailed(_code(error)) from error
        if response.get("StatusCode") != 202:
            raise WorkerInvokeFailed("unexpected status")


def result_key(project_id: str, request_id: str) -> str:
    return ai_result_key(project_id=project_id, request_id=request_id)


def proposal_bytes(wire: Mapping[str, Any]) -> bytes:
    """Canonical JSON bytes of a wire document (the artifact content, 10.1)."""
    return canonical_json(wire).encode("utf-8")
