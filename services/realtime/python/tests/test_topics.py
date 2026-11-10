import json
from pathlib import Path

import pytest
from simtj_realtime.topics import (
    MAX_TOPIC_BYTES,
    MAX_TOPIC_LEVELS,
    TopicIdError,
    build_run_topics,
    topic_kind_for,
)

FIXTURE = json.loads(
    (Path(__file__).parents[2] / "fixtures" / "topics.json").read_text(encoding="utf-8")
)


@pytest.mark.parametrize("case", FIXTURE["valid"])
def test_valid_cases(case: dict) -> None:
    topics = build_run_topics(case["env"], case["projectId"], case["runId"])
    assert topics.events == case["expected"]["events"]
    assert topics.telemetry == case["expected"]["telemetry"]


@pytest.mark.parametrize("case", FIXTURE["invalid"])
def test_invalid_cases(case: dict) -> None:
    with pytest.raises(TopicIdError) as info:
        build_run_topics(case["env"], case["projectId"], case["runId"])
    assert info.value.code == "TOPIC_ID_INVALID"
    assert info.value.argument == case["argument"]


def test_longest_topic_bounds() -> None:
    topics = build_run_topics("demo", "prj-" + "a" * 64, "run-" + "b" * 64)
    assert len(topics.telemetry.encode()) == 172 <= MAX_TOPIC_BYTES
    assert len(topics.telemetry.split("/")) == MAX_TOPIC_LEVELS


def test_topic_kind() -> None:
    assert topic_kind_for("run.telemetry") == "telemetry"
    assert topic_kind_for("run.stage") == "events"
