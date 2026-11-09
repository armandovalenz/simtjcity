"""Unit tests for the pure item builders of ``aws_store.py`` (task 10.2, X-11, SD-6).

Items describe synthetic demand only; volumes in other tests are assumptions, not observations.
"""

import json
from typing import Any

import pytest
from simtj_contracts import (
    MAX_METADATA_ITEM_BYTES,
    DemandPointer,
    parse_contract,
    project_items_partition_value,
)

from simtj_demand.aws_store import (
    KEY_ATTRIBUTES,
    NOT_DELETING_CONDITION,
    demand_pointer_item,
    fingerprint_claim_item,
    project_not_deleting_check,
    strip_key_attributes,
)
from simtj_demand.errors import BuilderError

PROJECT_ID = "prj-test"
FINGERPRINT = "sha256:" + "ab" * 32
CHECKSUM = "sha256:" + "cd" * 32
CORRELATION_ID = "11111111-1111-4111-8111-111111111111"
CREATED_AT = "2026-11-08T00:00:00.000Z"


def pointer(status: str, **overrides: Any) -> dict[str, Any]:
    args: dict[str, Any] = {
        "project_id": PROJECT_ID,
        "demand_revision_id": "demand-01abc",
        "network_revision_id": "net-0001",
        "zone_set_revision_id": "zones-0001",
        "demand_build_id": "dbuild-0001",
        "input_fingerprint": FINGERPRINT,
        "status": status,
        "correlation_id": CORRELATION_ID,
        "created_at": CREATED_AT,
    }
    if status == "READY":
        args.update(manifest_s3_key="projects/prj-test/demand/demand-01abc/manifest.json")
        args.update(manifest_checksum=CHECKSUM)
    else:
        args.update(failure_code="DEMAND_PERSIST_FAILED")
    args.update(overrides)
    return demand_pointer_item(**args)


def test_ready_pointer_has_gsi1_keys_and_project_items_pk() -> None:
    item = pointer("READY")
    assert item["PK"] == "PROJECT#prj-test"
    assert item["SK"] == "DEMAND#demand-01abc"
    assert item["GSI1PK"] == "ZONESET#zones-0001#DEMANDS"
    assert item["GSI1SK"] == f"{CREATED_AT}#demand-01abc"
    assert item["ProjectItemsPK"] == "PROJECTITEMS#prj-test"
    assert item["synthetic"] is True
    assert item["dataLabel"] == "SYNTHETIC_DEMAND"


def test_failed_pointer_has_failure_code_and_no_gsi1_keys() -> None:
    item = pointer("FAILED")
    assert item["failure"] == {"code": "DEMAND_PERSIST_FAILED"}
    assert "GSI1PK" not in item
    assert "GSI1SK" not in item
    assert "manifestS3Key" not in item
    assert item["ProjectItemsPK"] == project_items_partition_value(project_id=PROJECT_ID)


def test_fingerprint_claim_item_shape() -> None:
    item = fingerprint_claim_item(
        project_id=PROJECT_ID,
        input_fingerprint=FINGERPRINT,
        demand_revision_id="demand-01abc",
        created_at=CREATED_AT,
    )
    assert item == {
        "PK": "PROJECT#prj-test",
        "SK": f"DEMANDFP#{FINGERPRINT}",
        "ProjectItemsPK": "PROJECTITEMS#prj-test",
        "demandRevisionId": "demand-01abc",
        "createdAt": CREATED_AT,
    }


def test_project_not_deleting_check_targets_the_project_meta_item() -> None:
    check = project_not_deleting_check(PROJECT_ID)
    assert check["Key"] == {"PK": "PROJECT#prj-test", "SK": "META"}
    assert check["ConditionExpression"] == NOT_DELETING_CONDITION
    assert check["ConditionExpression"] == "attribute_not_exists(deleting) OR deleting <> :true"
    assert check["ExpressionAttributeValues"] == {":true": True}


@pytest.mark.parametrize("status", ["READY", "FAILED"])
def test_strip_key_attributes_leaves_a_parsable_pointer(status: str) -> None:
    item = pointer(status)
    assert KEY_ATTRIBUTES <= set(item) | {"GSI1PK", "GSI1SK"}
    stripped = strip_key_attributes(item)
    assert not (KEY_ATTRIBUTES & set(stripped))
    result = parse_contract("DemandPointer", stripped)
    assert result.ok and isinstance(result.value, DemandPointer)


def test_invalid_pointer_document_raises_internal_error_without_content() -> None:
    with pytest.raises(BuilderError) as excinfo:
        pointer("READY", demand_revision_id="NOT-AN-ID")
    assert excinfo.value.code == "INTERNAL_ERROR"
    assert "NOT-AN-ID" not in excinfo.value.message


def test_maximal_pointer_is_below_the_metadata_item_limit() -> None:
    """6.6: the longest ids and a 1024-character manifest key stay far below the item limit."""
    suffix = "a" * 47
    key = "projects/prj-" + "a" * 48 + "/" + "k" * 900
    ready = pointer(
        "READY",
        project_id="prj-" + "a" * 48,
        demand_revision_id="demand-" + suffix,
        network_revision_id="net-" + suffix,
        zone_set_revision_id="zones-" + suffix,
        demand_build_id="dbuild-" + suffix,
        manifest_s3_key=key[:1024],
    )
    failed = pointer("FAILED", project_id="prj-" + "a" * 48, demand_revision_id="demand-" + suffix)
    for item in (ready, failed):
        assert len(json.dumps(item).encode("utf-8")) < MAX_METADATA_ITEM_BYTES
