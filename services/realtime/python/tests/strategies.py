"""Hypothesis strategies for RunEvent wire documents, built from the committed contract fixtures."""

from typing import Any

from helpers import foreign_documents, valid_run_event_fixtures
from hypothesis import strategies as st

RUN_POOL = ("run-a", "run-b")

_TEMPLATES = valid_run_event_fixtures()
_FOREIGN = foreign_documents()


@st.composite
def valid_events(draw: st.DrawFn) -> dict[str, Any]:
    """A valid RunEvent: a fixture template with small sequences and a pooled runId, so repeats
    and lower sequences occur."""
    doc = dict(draw(st.sampled_from(_TEMPLATES)))
    doc["runId"] = draw(st.sampled_from(RUN_POOL))
    doc["sequence"] = draw(st.integers(min_value=0, max_value=4))
    doc["correlationId"] = draw(st.uuids()).hex
    doc["correlationId"] = str(__import__("uuid").UUID(doc["correlationId"]))
    doc["eventId"] = f"ev-{draw(st.integers(min_value=0, max_value=999)):03d}"
    return doc


@st.composite
def mutated_events(draw: st.DrawFn) -> dict[str, Any]:
    doc = dict(draw(valid_events()))
    how = draw(st.sampled_from(("dropEventId", "negativeSequence", "unknownType", "extraKey")))
    if how == "dropEventId":
        del doc["eventId"]
    elif how == "negativeSequence":
        doc["sequence"] = -1
    elif how == "unknownType":
        doc["type"] = "run.unknown"
    else:
        doc["extra"] = 1
    return doc


foreign_events = st.sampled_from(_FOREIGN)
