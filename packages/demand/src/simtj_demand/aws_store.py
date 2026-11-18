"""Projects_Table item builders of the Demand_Builder (design "Projects_Table items written by
the builder", X-11). The boto3 ``Boto3Store`` follows the builders (task 12.1).

Everything here is pure: dictionaries in, dictionaries out, no I/O. Each project-owned item carries
``ProjectItemsPK`` (infrastructure A-47, geospatial-persistence GP-21), whose value always comes
from ``project_items_partition_value`` and is never formatted by hand. All items describe synthetic
demand only.
"""

from __future__ import annotations

import os
from collections.abc import Sequence
from decimal import Decimal
from typing import Any, Final

from boto3.dynamodb.types import TypeDeserializer, TypeSerializer
from botocore.exceptions import ClientError
from simtj_contracts import (
    SYNTHETIC_DEMAND,
    DemandPointer,
    parse_contract,
    project_items_partition_value,
)
from simtj_contracts.validation import to_wire

from simtj_demand.errors import BuilderError
from simtj_demand.ports import REMOVE, PublishResult, StatusUpdate

SCHEMA_VERSION: Final = "1.0.0"

PROJECT_META_SK: Final = "META"
NOT_DELETING_CONDITION: Final = "attribute_not_exists(deleting) OR deleting <> :true"

# Attributes that belong to the table, not to a contract. ``strip_key_attributes`` removes them
# before ``parse_contract`` (the contracts are strict objects).
KEY_ATTRIBUTES: Final[frozenset[str]] = frozenset(
    {"PK", "SK", "GSI1PK", "GSI1SK", "ProjectItemsPK"}
)


def project_pk(project_id: str) -> str:
    return f"PROJECT#{project_id}"


def demand_pointer_sk(demand_revision_id: str) -> str:
    return f"DEMAND#{demand_revision_id}"


def fingerprint_claim_sk(input_fingerprint: str) -> str:
    return f"DEMANDFP#{input_fingerprint}"


def demand_build_sk(demand_build_id: str) -> str:
    return f"DBUILD#{demand_build_id}"


def zone_set_sk(zone_set_revision_id: str) -> str:
    return f"ZONESET#{zone_set_revision_id}"


def area_sk(area_id: str) -> str:
    return f"AREA#{area_id}"


def demands_by_zone_set_partition(zone_set_revision_id: str) -> str:
    """``GSI1PK`` of the READY Demand_Pointers of one zone set revision (GP-4)."""
    return f"ZONESET#{zone_set_revision_id}#DEMANDS"


def demand_pointer_item(
    *,
    project_id: str,
    demand_revision_id: str,
    network_revision_id: str,
    zone_set_revision_id: str,
    demand_build_id: str,
    input_fingerprint: str,
    status: str,
    correlation_id: str,
    created_at: str,
    manifest_s3_key: str | None = None,
    manifest_checksum: str | None = None,
    failure_code: str | None = None,
    origin: str = "USER",
    assumptions_version: str | None = None,
) -> dict[str, Any]:
    """The Demand_Pointer item.

    ``READY`` carries the manifest key and checksum and the ``GSI1`` keys (GP-4). ``FAILED``
    carries ``failure.code`` and no ``GSI1`` keys, so ``listDemandRevisions`` shows only ``READY``
    revisions (SD-6). The document is validated against the ``DemandPointer`` contract; a document
    that fails is a builder bug and raises ``INTERNAL_ERROR`` without echoing any content.
    """
    document: dict[str, Any] = {
        "schemaVersion": SCHEMA_VERSION,
        "demandRevisionId": demand_revision_id,
        "projectId": project_id,
        "networkRevisionId": network_revision_id,
        "zoneSetRevisionId": zone_set_revision_id,
        "demandBuildId": demand_build_id,
        "inputFingerprint": input_fingerprint,
        "status": status,
        "synthetic": True,
        "dataLabel": SYNTHETIC_DEMAND,
        "correlationId": correlation_id,
        "createdAt": created_at,
    }
    if origin == "DEFAULT":
        # D-15: a default demand revision names its origin and the assumptions version (16.11).
        document["origin"] = "DEFAULT"
        document["assumptionsVersion"] = assumptions_version
    if status == "READY":
        document["manifestS3Key"] = manifest_s3_key
        document["manifestChecksum"] = manifest_checksum
    if status == "FAILED":
        document["failure"] = {"code": failure_code}
    try:
        result = parse_contract("DemandPointer", document)
    except (TypeError, ValueError) as exc:
        raise BuilderError("INTERNAL_ERROR") from exc
    if not result.ok or not isinstance(result.value, DemandPointer):
        raise BuilderError("INTERNAL_ERROR")
    item: dict[str, Any] = {
        **to_wire(result.value),
        "PK": project_pk(project_id),
        "SK": demand_pointer_sk(demand_revision_id),
        "ProjectItemsPK": project_items_partition_value(project_id=project_id),
    }
    if status == "READY":
        item["GSI1PK"] = demands_by_zone_set_partition(zone_set_revision_id)
        item["GSI1SK"] = f"{created_at}#{demand_revision_id}"
    return item


def fingerprint_claim_item(
    *,
    project_id: str,
    input_fingerprint: str,
    demand_revision_id: str,
    created_at: str,
) -> dict[str, Any]:
    """The Input_Fingerprint claim (SD-5): internal ``{demandRevisionId, createdAt}``."""
    return {
        "PK": project_pk(project_id),
        "SK": fingerprint_claim_sk(input_fingerprint),
        "ProjectItemsPK": project_items_partition_value(project_id=project_id),
        "demandRevisionId": demand_revision_id,
        "createdAt": created_at,
    }


def project_not_deleting_check(project_id: str) -> dict[str, Any]:
    """The ``ConditionCheck`` entry of ``transact_publish`` on ``PROJECT#<id>`` / ``META`` (X-11).

    It passes when ``deleting`` is absent or not ``true``. The Project item is checked, never
    written, so the builder needs ``dynamodb:ConditionCheckItem`` and no write on it.
    """
    return {
        "Key": {"PK": project_pk(project_id), "SK": PROJECT_META_SK},
        "ConditionExpression": NOT_DELETING_CONDITION,
        "ExpressionAttributeValues": {":true": True},
    }


def strip_key_attributes(item: dict[str, Any]) -> dict[str, Any]:
    """Remove the table key attributes and ``ProjectItemsPK`` before ``parse_contract``."""
    return {name: value for name, value in item.items() if name not in KEY_ATTRIBUTES}


# --- boto3 Store (task 12.1, X-02, X-11) ---------------------------------------------------
#
# The adapter below is the only part of this module that performs I/O. Nothing in the unit tests
# reaches AWS: they drive it through ``botocore.stub.Stubber``. Region and credentials come from
# the standard boto3 chain (``AWS_REGION`` on Fargate); no region is hardcoded.

PROJECTS_TABLE_ENV: Final = "PROJECTS_TABLE"
_CONDITIONAL_FAILED: Final = "ConditionalCheckFailedException"
_TRANSACTION_CANCELLED: Final = "TransactionCanceledException"
_RESERVED_SET_NAMES: Final[frozenset[str]] = frozenset({"PK", "SK", "ProjectItemsPK", "status"})


def _to_ddb_value(value: Any) -> Any:
    """Python -> DynamoDB-serializable (floats become ``Decimal``; ``REMOVE`` is rejected)."""
    if isinstance(value, float):
        return Decimal(repr(value))
    if isinstance(value, dict):
        return {k: _to_ddb_value(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_to_ddb_value(v) for v in value]
    return value


def _from_ddb_value(value: Any) -> Any:
    """DynamoDB-deserialized -> plain Python (integral ``Decimal`` -> ``int``, else ``float``)."""
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, dict):
        return {k: _from_ddb_value(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_from_ddb_value(v) for v in value]
    return value


_SERIALIZER: Final = TypeSerializer()
_DESERIALIZER: Final = TypeDeserializer()


def _marshal(values: dict[str, Any]) -> dict[str, Any]:
    return {k: _SERIALIZER.serialize(_to_ddb_value(v)) for k, v in values.items()}


def _unmarshal(item: dict[str, Any]) -> dict[str, Any]:
    return {k: _from_ddb_value(_DESERIALIZER.deserialize(v)) for k, v in item.items()}


def _error_code(error: ClientError) -> str:
    return str(error.response.get("Error", {}).get("Code", ""))


def _guarded_update(
    pk: str,
    sk: str,
    to: str,
    sources: Sequence[str],
    set_: dict[str, Any],
) -> dict[str, Any]:
    """The ``Update`` parameters of a guarded status change: ``SET`` only (GP-7, GP-21).

    ``set_`` holds attribute values; a ``REMOVE`` marker, a key attribute or ``status`` in it is a
    programming error and raises ``ValueError`` before any request is built.
    """
    if not sources:
        raise ValueError("sources must be non-empty")
    names = {"#status": "status"}
    values: dict[str, Any] = {":to": to}
    assignments = ["#status = :to"]
    for n, (name, value) in enumerate(set_.items()):
        if value is REMOVE:
            raise ValueError("REMOVE is not allowed: Demand_Build writes use SET only")
        if name in _RESERVED_SET_NAMES:
            raise ValueError("key attributes and status cannot be set through set_")
        names[f"#a{n}"] = name
        values[f":v{n}"] = value
        assignments.append(f"#a{n} = :v{n}")
    source_names = []
    for n, source in enumerate(sources):
        values[f":s{n}"] = source
        source_names.append(f":s{n}")
    return {
        "Key": _marshal({"PK": pk, "SK": sk}),
        "UpdateExpression": "SET " + ", ".join(assignments),
        "ConditionExpression": f"#status IN ({', '.join(source_names)})",
        "ExpressionAttributeNames": names,
        "ExpressionAttributeValues": _marshal(values),
    }


class Boto3Store:
    """``Store`` over the Projects_Table (low-level DynamoDB client)."""

    def __init__(self, client: Any = None, table_name: str | None = None) -> None:
        if table_name is None:
            table_name = os.environ.get(PROJECTS_TABLE_ENV)
        if not table_name:
            raise BuilderError("INTERNAL_ERROR")
        if client is None:
            import boto3  # noqa: PLC0415 - imported lazily so unit tests need no AWS setup

            client = boto3.client("dynamodb", region_name=os.environ.get("AWS_REGION"))
        self._client = client
        self._table = table_name

    def get_item(self, pk: str, sk: str) -> dict[str, Any] | None:
        response = self._client.get_item(
            TableName=self._table, Key=_marshal({"PK": pk, "SK": sk}), ConsistentRead=True
        )
        item = response.get("Item")
        return _unmarshal(item) if item is not None else None

    def update_status(
        self, pk: str, sk: str, to: str, sources: Sequence[str], set_: dict[str, Any]
    ) -> bool:
        params = _guarded_update(pk, sk, to, sources, set_)
        try:
            self._client.update_item(TableName=self._table, **params)
        except ClientError as error:
            if _error_code(error) == _CONDITIONAL_FAILED:
                return False
            raise
        return True

    def swap_attribute(
        self, pk: str, sk: str, name: str, expected: dict[str, Any], new: dict[str, Any]
    ) -> bool:
        """Compare-and-set of one map attribute: ``SET #n = :new`` if ``#n = :expected``."""
        try:
            self._client.update_item(
                TableName=self._table,
                Key=_marshal({"PK": pk, "SK": sk}),
                UpdateExpression="SET #n = :new",
                ConditionExpression="#n = :expected",
                ExpressionAttributeNames={"#n": name},
                ExpressionAttributeValues=_marshal({":new": new, ":expected": expected}),
            )
        except ClientError as error:
            if _error_code(error) == _CONDITIONAL_FAILED:
                return False
            raise
        return True

    def transact_publish(
        self, pointer: dict[str, Any], claim: dict[str, Any], build_update: StatusUpdate
    ) -> PublishResult:
        project_id = str(pointer["projectId"])
        check = project_not_deleting_check(project_id)
        update = _guarded_update(
            build_update.pk,
            build_update.sk,
            build_update.to,
            build_update.sources,
            build_update.set_,
        )
        absent = "attribute_not_exists(PK)"
        entries: list[dict[str, Any]] = [
            {
                "Put": {
                    "TableName": self._table,
                    "Item": _marshal(pointer),
                    "ConditionExpression": absent,
                }
            },
            {
                "Put": {
                    "TableName": self._table,
                    "Item": _marshal(claim),
                    "ConditionExpression": absent,
                }
            },
            {"Update": {"TableName": self._table, **update}},
            {
                "ConditionCheck": {
                    "TableName": self._table,
                    "Key": _marshal(check["Key"]),
                    "ConditionExpression": check["ConditionExpression"],
                    "ExpressionAttributeValues": _marshal(check["ExpressionAttributeValues"]),
                }
            },
        ]
        try:
            self._client.transact_write_items(TransactItems=entries)
        except ClientError as error:
            if _error_code(error) != _TRANSACTION_CANCELLED:
                raise
            return _publish_result(error)
        return PublishResult.PUBLISHED

    def put_if_absent(self, item: dict[str, Any]) -> bool:
        try:
            self._client.put_item(
                TableName=self._table,
                Item=_marshal(item),
                ConditionExpression="attribute_not_exists(PK)",
            )
        except ClientError as error:
            if _error_code(error) == _CONDITIONAL_FAILED:
                return False
            raise
        return True


def _publish_result(error: ClientError) -> PublishResult:
    """Map ``CancellationReasons`` (by entry index) to a ``PublishResult``.

    Entry 3 is the ``META`` check, 1 the claim, 2 the Demand_Build update. A reason on entry 0
    (the pointer ID already exists), a non-condition reason, or no reasons at all is a persistence
    failure (``DEMAND_PERSIST_FAILED``, retryable).
    """
    reasons = error.response.get("CancellationReasons") or []

    def failed(index: int) -> bool:
        return index < len(reasons) and reasons[index].get("Code") == "ConditionalCheckFailed"

    if failed(3):
        return PublishResult.PROJECT_DELETING
    if failed(1):
        return PublishResult.CLAIM_EXISTS
    if failed(2):
        return PublishResult.BUILD_NOT_ACTIVE
    raise BuilderError("DEMAND_PERSIST_FAILED") from error
