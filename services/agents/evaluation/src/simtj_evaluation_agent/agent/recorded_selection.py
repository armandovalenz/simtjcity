"""Select the Recorded_Model for a LOCAL run only (integrated-e2e R-EV-1).

LABEL: ``MODEL MODE: RECORDED``. The recording replays authored (``scripted``) turns, not a live
model. The selection is a non-deployed configuration: it needs ``SIMTJ_RECORDED_MODEL_CASE`` and
refuses to run when ``AWS_EXECUTION_ENV`` is set (the AgentCore container sets it), so a deployed
runtime can never silently answer from a recording. ``environ`` is passed in, never read here.
"""

from collections.abc import Mapping
from pathlib import Path

from simtj_evaluation_agent.agent.recorded_model import RecordedModel, Recording
from simtj_evaluation_agent.contracts import load_json

CASE_VARIABLE = "SIMTJ_RECORDED_MODEL_CASE"
DIRECTORY_VARIABLE = "SIMTJ_RECORDED_MODEL_DIR"
DEPLOYED_MARKER = "AWS_EXECUTION_ENV"
RECORDED_MODEL_ID = "scripted"
DEFAULT_DIRECTORY = Path(__file__).resolve().parents[3] / "evals" / "recordings"


class RecordedModelRefused(Exception):  # noqa: N818 - a refusal, not an error to retry
    """A recording was requested in a deployed runtime."""


def recorded_model_from(environ: Mapping[str, str]) -> RecordedModel | None:
    """The Recorded_Model when the local configuration asks for one, else ``None``."""
    case_id = environ.get(CASE_VARIABLE)
    if not case_id:
        return None
    if DEPLOYED_MARKER in environ:
        raise RecordedModelRefused("a recording cannot be selected in a deployed runtime")
    if "/" in case_id or "\\" in case_id or case_id.startswith("."):
        raise ValueError("the recorded case ID is a bare name")
    directory = Path(environ.get(DIRECTORY_VARIABLE, DEFAULT_DIRECTORY))
    recording = Recording.model_validate(load_json((directory / f"{case_id}.json").read_bytes()))
    return RecordedModel(recording, strict_inputs=True)
