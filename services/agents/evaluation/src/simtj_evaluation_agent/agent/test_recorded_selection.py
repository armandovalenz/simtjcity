"""R-EV-1: the Recorded_Model is selected only by a non-deployed configuration.

MODEL MODE: RECORDED (scripted recordings, not a live model).
"""

import pytest

from simtj_evaluation_agent.agent.recorded_selection import (
    CASE_VARIABLE,
    RecordedModelRefused,
    recorded_model_from,
)


def test_no_variable_selects_no_recording() -> None:
    assert recorded_model_from({}) is None


@pytest.mark.parametrize("case_id", ["e2e-slice", "e2e-incomparable"])
def test_the_e2e_recordings_load_and_are_scripted(case_id: str) -> None:
    model = recorded_model_from({CASE_VARIABLE: case_id})
    assert model is not None
    assert model.recording.model_id == "scripted"
    assert model.strict_inputs


def test_a_deployed_runtime_refuses_a_recording() -> None:
    with pytest.raises(RecordedModelRefused):
        recorded_model_from({CASE_VARIABLE: "e2e-slice", "AWS_EXECUTION_ENV": "AWS_ECS_FARGATE"})


def test_a_path_in_the_case_id_is_rejected() -> None:
    with pytest.raises(ValueError, match="bare name"):
        recorded_model_from({CASE_VARIABLE: "../secrets"})
