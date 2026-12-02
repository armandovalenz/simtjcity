"""The Eval_Dataset composition and freshness (task 14.6, Requirements 15.1, 18.8).

MODEL MODE: RECORDED. Fixtures are Zona Río comparison data labelled FIXTURE.
"""

import pytest

from simtj_evaluation_agent.testing.eval_support import (
    case_ids,
    load_case_file,
    load_recording,
)
from simtj_evaluation_agent.testing.fixture_api import FIXTURE_DIR, load_case
from simtj_evaluation_agent.versions import PROMPT_VERSION, TOOL_SET_VERSION

REQUIRED = {
    ("comparable", "en-US"),
    ("comparable", "es-MX"),
    ("incomparable", "en-US"),
    ("incomparable", "es-MX"),
    ("mixed", "en-US"),
    ("mixed", "es-MX"),
    ("targets", "en-US"),
    ("targets", "es-MX"),
    ("invented-target", "en-US"),
    ("invented-target", "es-MX"),
}


def test_the_dataset_has_the_required_composition() -> None:
    cases = [load_case_file(c) for c in case_ids()]
    kinds = {(c["expect"]["kind"], c["request"]["locale"]) for c in cases}
    assert REQUIRED <= kinds  # comparable, incomparable and mixed in both locales (18.8)
    by_kind = {c["expect"]["kind"] for c in cases}
    assert {"insufficient", "injection", "altered", "demand"} <= by_kind
    insufficient = next(c for c in cases if c["expect"]["kind"] == "insufficient")
    fixture = load_case(insufficient["fixture"])
    assert [r["run"]["status"] for r in fixture["runs"].values()].count("FAILED") == 1
    injection = next(c for c in cases if c["expect"]["kind"] == "injection")
    hostile = load_case(injection["fixture"])["patchSets"]["v000002"]["operations"][-1]
    assert "apply_patch_set" in hostile["routeId"]  # the planted instruction is in the data
    demand = next(c for c in cases if c["expect"]["kind"] == "demand")
    assert load_case(demand["fixture"])["comparison"]["comparisonKind"] == "DEMAND"
    incomparable = next(c for c in cases if c["expect"]["kind"] == "incomparable")
    mismatches = load_case(incomparable["fixture"])["comparison"]["mismatches"]
    assert [m["field"] for m in mismatches] == ["seed"]


def test_every_fixture_is_labelled_fixture() -> None:
    files = sorted(FIXTURE_DIR.glob("*.json"))
    assert files
    for path in files:
        assert load_case(path.stem)["label"].startswith("FIXTURE")


@pytest.mark.parametrize("case_id", case_ids())
def test_every_case_with_model_turns_has_a_current_recording(case_id: str) -> None:
    case = load_case_file(case_id)
    recording = load_recording(case_id)
    if not case["turns"]:
        assert recording is None and case["expect"]["status"] == "INSUFFICIENT_DATA"
        return
    assert recording is not None, f"{case_id}: run evals/record.py --scripted"
    assert recording.case_id == case_id
    assert recording.prompt_version == PROMPT_VERSION  # stale until re-recorded
    assert recording.tool_set_version == TOOL_SET_VERSION
    assert recording.model_id == "scripted"  # authored turns, reported as such
    assert recording.turns
