import json
import unicodedata

from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.guard.guard import guard_output
from simtj_planning_agent.limits import NOTE_ECHO_WINDOW
from simtj_planning_agent.testing.guard_support import (
    TEST_WORDING,
    make_candidate,
    make_ctx,
    make_index,
    make_output,
)
from simtj_planning_agent.testing.worker_support import (
    admitted,
    good_candidate,
    model_output,
    response,
    run_worker,
    stored,
)
from simtj_planning_agent.tools.ledger import ToolLedger

DEMAND = "demand-fixture-zona-rio-v1"
# No digits (the numeric rule would fire first) and no "a"/"e" (every causal phrase of the
# list holds one, so the causal check never fires first). Accented letters exercise NFC/NFD.
ALPHABET = "bcdfghijklmnñopqrstuvwxyzíóú "
FIELDS = ("rationale", "assumptions", "risks")


@st.composite
def notes_with_marker(draw: st.DrawFn) -> tuple[str, str]:
    marker = "ZQXJ" + draw(st.text("BCDFGHJKLMNPRSTVWY", min_size=8, max_size=8))
    head = draw(st.text(ALPHABET, max_size=200))
    tail = draw(st.text(ALPHABET, max_size=200))
    pad = draw(st.text(ALPHABET, min_size=NOTE_ECHO_WINDOW, max_size=NOTE_ECHO_WINDOW))
    return f"{head}{marker}{pad}{tail}", marker


def _echo(note: str, start: int, length: int, upper: bool, nfd: bool) -> str:
    part = note[start : start + length]
    part = part.upper() if upper else part
    return unicodedata.normalize("NFD" if nfd else "NFC", part)


@given(
    note_marker=notes_with_marker(),
    start=st.integers(0, 500),
    extra=st.integers(0, 40),
    upper=st.booleans(),
    nfd=st.booleans(),
    target=st.sampled_from(FIELDS),
    short=st.text(ALPHABET, min_size=1, max_size=NOTE_ECHO_WINDOW - 1),
    locale=st.sampled_from(["en-US", "es-MX"]),
)
def test_property_25_the_proposal_artifact_holds_no_note_text(
    note_marker: tuple[str, str],
    start: int,
    extra: int,
    upper: bool,
    nfd: bool,
    target: str,
    short: str,
    locale: str,
) -> None:
    """Feature: ai-planning-agent, Property 25: The Proposal_Artifact holds no note text
    Validates: Requirements 10.5, 10.7

    Echoes are copies of at least NOTE_ECHO_WINDOW characters, the unit Requirement 10.7 detects.
    """
    note, marker = note_marker
    # The marker sits in a 24-character window, so any echo of the marker is detectable.
    m = note.index(marker)
    begin = max(0, min(start % (m + 1), len(note) - NOTE_ECHO_WINDOW))
    length = max(NOTE_ECHO_WINDOW, m + len(marker) - begin) + extra
    echo = _echo(note, begin, length, upper, nfd)

    # 1. Guard level: the echoed candidate is removed with NOTE_ECHO.
    ctx = make_ctx(note=note, locale=locale)
    candidate = make_candidate(ctx)
    if target == "rationale":
        candidate["rationale"] = f"Consider this. {echo}"
    else:
        candidate[target] = [*candidate[target], echo]
    result = guard_output(
        json.dumps(make_output([candidate])), ctx, make_index(), ToolLedger(), TEST_WORDING
    )
    assert [r.reason for r in result.rejections] == ["NOTE_ECHO"]

    # A note shorter than the window never causes NOTE_ECHO.
    short_ctx = make_ctx(note=short, locale=locale)
    plain = make_candidate(short_ctx)
    plain["risks"] = [*plain["risks"], short]
    kept = guard_output(
        json.dumps(make_output([plain])), short_ctx, make_index(), ToolLedger(), TEST_WORDING
    )
    assert all(r.reason != "NOTE_ECHO" for r in kept.rejections)

    # 2. Worker level: a model that copies the note stores and logs no trace of the marker.
    copying = good_candidate(locale, DEMAND, "reduce_travel_time", candidate_id="cand-copy")
    copying["rationale"] = f"Consider this. {echo}"
    clean = good_candidate(locale, DEMAND, "reduce_travel_time", candidate_id="cand-clean")
    world, event = admitted([response(model_output([copying, clean]))], locale=locale, note=note)
    logs = run_worker(world, event)
    item = stored(world, event["requestId"])
    assert item["status"] == "SUCCEEDED"
    folded = marker.casefold()
    for raw in world.api.artifacts.objects.values():
        assert folded not in unicodedata.normalize("NFC", raw.decode("utf-8")).casefold()
    assert folded not in json.dumps(item, ensure_ascii=False).casefold()
    assert all(folded not in line.casefold() for line in logs.lines)
    every_item = list(world.api.store.snapshot().values())
    assert folded not in json.dumps(every_item, ensure_ascii=False, default=str).casefold()
