"""Topic_Builder (Requirement 7), Python twin of ``services/realtime/src/topics.ts``."""

import re
from dataclasses import dataclass
from typing import Literal

ENV_NAMES: tuple[str, ...] = ("dev", "demo")
TOPIC_PROJECT_ID_PATTERN = re.compile(r"prj-[a-z0-9-]{1,64}")
TOPIC_RUN_ID_PATTERN = re.compile(r"run-[a-z0-9-]{1,64}")
MAX_TOPIC_BYTES = 256
MAX_TOPIC_LEVELS = 7

TopicArgument = Literal["env", "projectId", "runId"]


class TopicIdError(ValueError):
    """A topic argument failed validation. ``argument`` names the first failing one."""

    code = "TOPIC_ID_INVALID"

    def __init__(self, argument: TopicArgument) -> None:
        super().__init__(f"Invalid topic argument: {argument}")
        self.argument: TopicArgument = argument


@dataclass(frozen=True)
class RunTopics:
    events: str
    telemetry: str


def build_run_topics(env: str, project_id: str, run_id: str) -> RunTopics:
    """Checks run in argument order. ``fullmatch`` stops a trailing newline slipping past ``$``."""
    if env not in ENV_NAMES:
        raise TopicIdError("env")
    if TOPIC_PROJECT_ID_PATTERN.fullmatch(project_id) is None:
        raise TopicIdError("projectId")
    if TOPIC_RUN_ID_PATTERN.fullmatch(run_id) is None:
        raise TopicIdError("runId")
    base = f"simtj/{env}/projects/{project_id}/runs/{run_id}"
    return RunTopics(events=f"{base}/events", telemetry=f"{base}/telemetry")


def topic_kind_for(event_type: str) -> Literal["events", "telemetry"]:
    """``run.telemetry`` goes to the Telemetry_Topic; every other event type to Events_Topic."""
    return "telemetry" if event_type == "run.telemetry" else "events"
