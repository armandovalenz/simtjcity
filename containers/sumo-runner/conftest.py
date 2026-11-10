"""Session fixtures for the sumo-runner tests."""

from __future__ import annotations

import os
import secrets
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

import boto3
import pytest
from simtj_runner.sumo_binaries import require_sumo_binaries

ENV_ENDPOINT = "DYNAMODB_LOCAL_ENDPOINT"
MISSING_ENDPOINT_MESSAGE = "DynamoDB Local endpoint missing"


@pytest.fixture(scope="session")
def sumo_binaries() -> dict[str, str]:
    """Used by every ``@pytest.mark.sumo`` test; fails (never skips) when a binary is absent."""
    return require_sumo_binaries()


@dataclass(frozen=True)
class DdbHarness:
    """A uniquely named pair of tables on DynamoDB Local (the design's key schema)."""

    client: Any
    endpoint: str
    simulations: str
    projects: str


def _str_attr(name: str) -> dict[str, str]:
    return {"AttributeName": name, "AttributeType": "S"}


@pytest.fixture(scope="session")
def ddb() -> Iterator[DdbHarness]:
    """DynamoDB Local tables, created through boto3 as ``services/simulation`` does.

    Fails (never skips) when ``DYNAMODB_LOCAL_ENDPOINT`` is unset or unreachable. Credentials
    are emulator-only dummies; no real AWS account is involved.
    """
    endpoint = os.environ.get(ENV_ENDPOINT, "")
    if not endpoint:
        pytest.fail(
            f"{MISSING_ENDPOINT_MESSAGE}: set {ENV_ENDPOINT}. Start it with "
            "`docker compose -f services/simulation/test/local/compose.yaml up -d --wait`."
        )
    client = boto3.client(
        "dynamodb",
        endpoint_url=endpoint,
        region_name="us-west-2",
        aws_access_key_id="simtjlocal",
        aws_secret_access_key="simtjlocalsecret",
    )
    try:
        client.list_tables(Limit=1)
    except Exception:  # noqa: BLE001 - any connection failure is the same blocker
        pytest.fail(f"{MISSING_ENDPOINT_MESSAGE}: DynamoDB Local is unreachable at {endpoint}.")
    suffix = secrets.token_hex(5)
    projects = f"SimTJ-Runner-Projects-{suffix}"
    simulations = f"SimTJ-Runner-Simulations-{suffix}"
    key_schema = [
        {"AttributeName": "PK", "KeyType": "HASH"},
        {"AttributeName": "SK", "KeyType": "RANGE"},
    ]
    client.create_table(
        TableName=projects,
        BillingMode="PAY_PER_REQUEST",
        KeySchema=key_schema,
        AttributeDefinitions=[_str_attr("PK"), _str_attr("SK")],
    )
    client.create_table(
        TableName=simulations,
        BillingMode="PAY_PER_REQUEST",
        KeySchema=key_schema,
        AttributeDefinitions=[
            _str_attr("PK"),
            _str_attr("SK"),
            _str_attr("GSI1PK"),
            _str_attr("GSI1SK"),
            _str_attr("ProjectItemsPK"),
        ],
        GlobalSecondaryIndexes=[
            {
                "IndexName": "GSI1",
                "KeySchema": [
                    {"AttributeName": "GSI1PK", "KeyType": "HASH"},
                    {"AttributeName": "GSI1SK", "KeyType": "RANGE"},
                ],
                "Projection": {"ProjectionType": "ALL"},
            },
            {
                "IndexName": "ProjectItemsIndex",
                "KeySchema": [{"AttributeName": "ProjectItemsPK", "KeyType": "HASH"}],
                "Projection": {"ProjectionType": "INCLUDE", "NonKeyAttributes": ["status"]},
            },
        ],
    )
    try:
        yield DdbHarness(client, endpoint, simulations, projects)
    finally:
        client.delete_table(TableName=projects)
        client.delete_table(TableName=simulations)
