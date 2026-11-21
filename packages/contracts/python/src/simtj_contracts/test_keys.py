"""Key_Builder unit tests, Python side (Requirements 22.3, 22.4, 22.7, 26.14, 26.15; task 13.3).

The twin of TS ``src/storage/keys.test.ts``. ``parseKey`` is TS-only (22.6), so it has no
case here. Property tests (13.5-13.8) cover the FOR ALL coverage; this file pins the fixed
examples the task names:

- trajectory chunk indices 1 and 9999 format as ``0001`` and ``9999``; 0 and 10000 raise
  ``KeyBuilderError`` (22.3);
- the key strings carry no ``latest``, date or other mutable segment (22.7);
- the committed ``fixtures/keys/project-deletion-keys.json`` values match what the DynamoDB
  key builders produce, so the TS and Python runs agree (26.14, 26.15, 26.17);
- one happy path and one ``KeyBuilderError`` for the S3 builders (22.4).
"""

import re
from pathlib import Path

import pytest

from simtj_contracts.keys import (
    KeyBuilderError,
    network_manifest_key,
    project_deletion_record_key,
    project_items_partition_value,
    run_output_key,
    run_trajectory_key,
    signal_state_chunk_key,
)
from simtj_contracts.validation import load_json

# Shared with src/storage/keys.test.ts so both languages assert the same key values.
_DELETION_KEYS = load_json(
    (Path(__file__).parents[3] / "fixtures" / "keys" / "project-deletion-keys.json").read_bytes()
)["cases"]

_TRAJECTORY_ARGS = {"project_id": "prj-zonario", "run_id": "run-zonario01"}

# A literal is mutable if it says `latest` or embeds a YYYY / YYYY-MM-DD date (22.7).
_MUTABLE = re.compile(r"(^|[/_-])latest([/_.-]|$)|\b\d{4}(-\d{2}(-\d{2})?)?\b", re.IGNORECASE)


def test_chunk_indices_1_and_9999_format_as_padded_digits() -> None:
    assert (
        run_trajectory_key(**_TRAJECTORY_ARGS, chunk_index=1)
        == "projects/prj-zonario/runs/run-zonario01/outputs/trajectories-0001.json.gz"
    )
    assert (
        run_trajectory_key(**_TRAJECTORY_ARGS, chunk_index=9999)
        == "projects/prj-zonario/runs/run-zonario01/outputs/trajectories-9999.json.gz"
    )


@pytest.mark.parametrize("bad", [0, 10000])
def test_chunk_indices_0_and_10000_raise_naming_chunk_index(bad: int) -> None:
    with pytest.raises(KeyBuilderError) as info:
        run_trajectory_key(**_TRAJECTORY_ARGS, chunk_index=bad)
    assert info.value.argument == "chunk_index"
    # The rejected value is never leaked in the message.
    assert str(bad) not in str(info.value)


def test_happy_path_s3_key_has_no_mutable_segment() -> None:
    key = network_manifest_key(
        project_id="prj-zonario",
        area_id="area-zonario",
        network_revision_id="net-zonario01",
    )
    assert key == "projects/prj-zonario/areas/area-zonario/revisions/net-zonario01/manifest.json"
    # The only non-ID segments are literals; none is `latest`, a date or otherwise mutable.
    for segment in ("projects", "areas", "revisions", "manifest.json"):
        assert _MUTABLE.search(segment) is None


def test_malformed_s3_argument_raises_naming_the_argument() -> None:
    with pytest.raises(KeyBuilderError) as info:
        network_manifest_key(
            project_id="prj-zonario",
            area_id="not-an-area-id",
            network_revision_id="net-zonario01",
        )
    assert info.value.argument == "areaId"
    assert "not-an-area-id" not in str(info.value)


def test_matches_committed_project_deletion_key_fixture() -> None:
    assert len(_DELETION_KEYS) >= 3
    ids = [case["projectId"] for case in _DELETION_KEYS]
    # At least one projectId is a string prefix of another (26.17 via fixture).
    assert any(a != b and b.startswith(a) for a in ids for b in ids)

    for case in _DELETION_KEYS:
        pid = case["projectId"]
        assert project_deletion_record_key(project_id=pid) == case["projectDeletionRecordKey"]
        assert project_items_partition_value(project_id=pid) == case["projectItemsPartitionValue"]


def test_signal_state_chunk_key_format_and_rejection() -> None:
    """Key_Builder ``signal_state_chunk_key`` (3d-sumo-scene DC-44), TS ``signalStateChunkKey``."""
    assert (
        signal_state_chunk_key(**_TRAJECTORY_ARGS, chunk_index=1)
        == "projects/prj-zonario/runs/run-zonario01/outputs/signal-states-0001.json.gz"
    )
    assert signal_state_chunk_key(**_TRAJECTORY_ARGS, chunk_index=9999).endswith(
        "signal-states-9999.json.gz"
    )
    for bad in (0, 10000, True):
        with pytest.raises(KeyBuilderError) as info:
            signal_state_chunk_key(**_TRAJECTORY_ARGS, chunk_index=bad)
        assert info.value.argument == "chunk_index"


def test_run_output_key_reserves_the_signal_state_names() -> None:
    with pytest.raises(KeyBuilderError):
        run_output_key(**{**_TRAJECTORY_ARGS}, name="signal-states-0012.json.gz")
    assert run_output_key(**_TRAJECTORY_ARGS, name="signal-states.json").endswith(
        "/outputs/signal-states.json"
    )


def test_network_sidewalks_key_lives_in_the_revision_prefix() -> None:
    from simtj_contracts import network_sidewalks_key

    assert (
        network_sidewalks_key(project_id="prj-a", area_id="area-a", network_revision_id="net-a")
        == "projects/prj-a/areas/area-a/revisions/net-a/sidewalks.geojson"
    )
