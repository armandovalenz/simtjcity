"""AI Helper properties (slice 1). Each docstring starts with the property title.

There is no ``requirements.md`` for the Helper slice yet; ``Validates`` names the clause of the
task brief and of ``ai-agents.md`` / ``product.md`` each property enforces. Generators are
bounded by the contract limits (at most 50 ids per list, 20 citations).
"""

from decimal import Decimal
from typing import Any

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import MAX_HELPER_ID_LIST, MAX_SUMO_ID_LENGTH, parse_contract
from simtj_contracts.strategies import ids
from simtj_contracts.validation import to_wire

from simtj_planning_agent.agent.untrusted import unwrap_untrusted, wrap_untrusted
from simtj_planning_agent.guard.numeric import numeric_tokens
from simtj_planning_agent.helper.chat import run_helper_chat
from simtj_planning_agent.helper.citations import MAX_CITATIONS, CitationLedger
from simtj_planning_agent.helper.identity import actor_id
from simtj_planning_agent.helper.memory import (
    NAMESPACE_ROOT,
    actor_prefix,
    clear_memory,
    list_memory,
)
from simtj_planning_agent.helper.prompts import map_context
from simtj_planning_agent.helper.reply_guard import disallowed_numbers
from simtj_planning_agent.helper.sanitize import sanitize_text
from simtj_planning_agent.helper.tools import HelperScope, HelperToolset
from simtj_planning_agent.helper.untrusted_text import neutralize_id
from simtj_planning_agent.testing.fakes import AREA_ID, NETWORK_REVISION_ID, PROJECT_ID
from simtj_planning_agent.testing.helper_eval_support import tool_results_text
from simtj_planning_agent.testing.helper_support import (
    CORRELATION_ID,
    EDGE_ID,
    ROUTES,
    SIGNALIZED_JUNCTION,
    SUB_A,
    InMemoryRecords,
    chat_request,
    helper_api,
    make_deps,
    make_token,
)
from simtj_planning_agent.testing.runtime_support import fixed_bytes, fixture_client_factory
from simtj_planning_agent.testing.scripted_model import text_turn, tool_turn
from simtj_planning_agent.tools.ledger import ToolLedger

from simtj_contracts import HelperMemoryClearRequest, HelperMemoryListRequest  # isort: skip

_LOCAL = st.text(alphabet="abcdefghijklmnopqrstuvwxyz0123456789", min_size=3, max_size=12)
_SUBS = st.builds("sub-{}".format, _LOCAL)
_PROJECTS = st.builds("prj-{}".format, _LOCAL)


@given(
    local=_LOCAL,
    domain=_LOCAL,
    suffix=st.text(alphabet="abc ", max_size=10),
    which=st.sampled_from(["email", "jwt", "aws", "bearer"]),
)
def test_property_h1_sanitized_text_holds_no_secret(
    local: str, domain: str, suffix: str, which: str
) -> None:
    """Property H1: sanitized memory text holds no email, token or key, and sanitizing twice
    changes nothing.

    Validates: task brief "Sanitize before writing (no PII/secrets/tokens)".
    """
    secret = {
        "email": f"{local}@{domain}.com",
        "jwt": f"eyJ{local}abc.eyJ{domain}abc.sig{local}",
        "aws": "AKIA" + (local + domain).upper().ljust(16, "A")[:16],
        "bearer": f"Bearer {local}{domain}0123",
    }[which]
    clean = sanitize_text(f"note {secret} {suffix} end")
    assert secret not in clean
    assert sanitize_text(clean) == clean


@given(
    records=st.lists(
        st.tuples(
            st.sampled_from(["a", "b", "p"]),
            st.sampled_from(["summaries/s1/", "semantic/", "preferences/", "other/"]),
        ),
        max_size=30,
    ),
    scope=st.sampled_from(["ALL", "SELECTED"]),
)
def test_property_h2_memory_never_crosses_actors(
    records: list[tuple[str, str]], scope: str
) -> None:
    """Property H2: listing or clearing memory touches only records under the caller's own
    (project, caller) namespace; every other actor's and project's record survives.

    Validates: task brief "Namespace by projectId and caller identity ... nothing crosses
    projects".
    """
    actors = {
        "a": actor_id(PROJECT_ID, SUB_A),
        "b": actor_id(PROJECT_ID, "sub-b"),
        "p": actor_id("prj-other", SUB_A),
    }
    store = InMemoryRecords()
    owner: dict[str, str] = {}
    for index, (who, tail) in enumerate(records):
        record_id = f"rec-{index:03d}"
        store.add(record_id, f"{NAMESPACE_ROOT}/{actors[who]}/{tail}", f"text {index}")
        owner[record_id] = who
    mine = actors["a"]
    listed = list_memory(
        store,
        HelperMemoryListRequest.model_validate({"projectId": PROJECT_ID, "limit": 50}),
        mine,
        CORRELATION_ID,
    )
    assert all(owner[r.memory_id] == "a" for r in listed.records)
    clear: dict[str, Any] = {
        "projectId": PROJECT_ID,
        "scope": scope,
        "idempotencyKey": "idem-helper-property-clear",
    }
    if scope == "SELECTED":
        clear["recordIds"] = list(owner)[:50] or ["rec-none"]
    clear_memory(store, HelperMemoryClearRequest.model_validate(clear), mine, CORRELATION_ID)
    assert all(owner[r] == "a" for r in store.deleted)
    assert all(r in store.records for r, who in owner.items() if who != "a")
    assert all(
        not any(n.startswith(actor_prefix(mine)) for n in r.namespaces) or False
        for r in store.records.values()
        if scope == "ALL"
    )


@given(project=_PROJECTS, other=_PROJECTS, sub=_SUBS, other_sub=_SUBS)
def test_property_h3_actor_ids_are_injective_and_prefix_safe(
    project: str, other: str, sub: str, other_sub: str
) -> None:
    """Property H3: two different (project, caller) pairs never share an actor namespace, and
    no actor prefix is a prefix of another.

    Validates: task brief "caller identity (from authenticated identity, never from the body)".
    """
    one, two = actor_id(project, sub), actor_id(other, other_sub)
    if (project, sub) != (other, other_sub):
        assert one != two
        assert not actor_prefix(one).startswith(actor_prefix(two))
        assert not actor_prefix(two).startswith(actor_prefix(one))


_NUMBERS = st.lists(st.integers(min_value=0, max_value=10_000), max_size=8)


@given(allowed=_NUMBERS, extra=st.integers(min_value=10_001, max_value=99_999))
def test_property_h4_reply_numbers_must_come_from_allowed_sources(
    allowed: list[int], extra: int
) -> None:
    """Property H4: a reply that states only allowed numbers passes the guard, and one extra
    number that is not allowed is always flagged.

    Validates: ai-agents.md "Never invent a number"; task brief "memory ... never supply
    numbers" (memory is not in the allowed set).
    """
    permitted = {Decimal(n) for n in allowed}
    grounded = (
        "Values: " + ", ".join(f"item {chr(97 + i)} is {n}" for i, n in enumerate(allowed)) + "."
    )
    assert disallowed_numbers(grounded, permitted) == []
    assert disallowed_numbers(grounded + f" Also {extra}.", permitted) == [Decimal(extra)]


# One toolset parses the fixture once; each example swaps in a fresh citation ledger.
_API = helper_api()
_FACTORY = fixture_client_factory(_API)
_TOOLSET = HelperToolset(
    HelperScope(PROJECT_ID, AREA_ID, NETWORK_REVISION_ID, "en-US", CORRELATION_ID),
    _FACTORY(PROJECT_ID, make_token(SUB_A), CORRELATION_ID),
    ToolLedger(),
    CitationLedger(),
    "0" * 32,
)
_ID_TEXT = st.text(alphabet="abcdefghijklmnopqrstuvwxyz0123456789-#", min_size=1, max_size=20)
_KNOWN_ROUTES = tuple(ROUTES)


@given(
    edges=st.lists(st.sampled_from([EDGE_ID, "-1020650447", "ghost"]) | _ID_TEXT, max_size=20),
    junctions=st.lists(st.sampled_from([SIGNALIZED_JUNCTION, "ghost"]) | _ID_TEXT, max_size=20),
    routes=st.lists(st.sampled_from(_KNOWN_ROUTES) | _ID_TEXT, max_size=20),
)
def test_property_h5_citations_and_highlights_resolve_in_the_network_revision(
    edges: list[str], junctions: list[str], routes: list[str]
) -> None:
    """Property H5: every citation names an id that exists in the stated network revision,
    there are at most 20, a highlight lists only catalog routes, and the built response
    satisfies the HelperChatResponse contract.

    Validates: task brief "Every claim from tools becomes a HelperCitation" and "Emit
    highlightTransitRoutes only for route ids that exist in the catalog".
    """
    _TOOLSET.citations = CitationLedger()
    _TOOLSET.invoke("get_network_facts", {"edgeIds": edges, "junctionIds": junctions})
    _TOOLSET.invoke("get_signal_programs", {"junctionIds": junctions})
    _TOOLSET.invoke("get_transit_catalog", {"routeIds": routes})
    _TOOLSET.invoke("highlight_transit_routes", {"routeIds": routes})
    ledger = _TOOLSET.citations
    roads = _TOOLSET._roads()  # noqa: SLF001 - the memoized fixture read
    assert roads is not None
    edge_ids = {e.id for e in roads.edges}
    junction_ids = {j.id for j in roads.junctions}
    assert len(ledger.citations) <= MAX_CITATIONS
    for c in ledger.citations:
        assert c["networkRevisionId"] == NETWORK_REVISION_ID
        if c["type"] == "edge":
            assert c["edgeId"] in edge_ids
        elif c["type"] == "junction":
            assert c["junctionId"] in junction_ids
        else:
            assert c["routeId"] in ROUTES
    assert set(ledger.highlighted_route_ids) <= set(ROUTES)
    response = {
        "sessionId": "session-0123456789abcdef",
        "reply": "ok",
        "citations": ledger.citations,
        "uiActions": ledger.ui_actions(),
        "disclosure": "AI",
        "correlationId": CORRELATION_ID,
    }
    assert parse_contract("HelperChatResponse", response).ok


@given(key=st.text(alphabet="abcdefghijklmnopqrstuvwxyz", min_size=1, max_size=12))
def test_property_h6_unknown_request_fields_are_always_rejected(key: str) -> None:
    """Property H6: a request with any field the contract does not define is rejected before
    the model runs, whatever the field is called.

    Validates: task brief "Validate input at the boundary; reject unknown fields".
    """
    known = set(chat_request())
    deps, model = make_deps(helper_api(), [])
    request = chat_request(**{f"x{key}": "v"})
    assert f"x{key}" not in known
    result = run_helper_chat(request, make_token(SUB_A), CORRELATION_ID, deps)
    assert result.status == 400 and model.requests == []


def test_toolset_random_bytes_helper_is_deterministic() -> None:
    assert fixed_bytes()(16) != fixed_bytes(99)(16)


_NUMBER_TEXT = st.one_of(
    st.integers(0, 10**6).map(str),
    st.decimals(0, 10**4, places=2, allow_nan=False, allow_infinity=False).map(str),
    st.sampled_from(["14.7", "3", "1", "5.56", "20.0", "30", "9393312661"]),
)
_REPLY = st.lists(_NUMBER_TEXT, max_size=4).map(lambda ns: "Facts: " + "; ".join(ns) + ".")


@given(first=_REPLY, repair=_REPLY)
def test_property_h7_the_final_reply_never_holds_a_number_absent_from_tools_and_request(
    first: str, repair: str
) -> None:
    """Property H7: whatever the model writes in its reply and in its one repair turn, a 200
    reply holds only numbers found in a tool result or the user's request, a failed turn is never
    an INTERNAL_ERROR, and there is at most one repair turn.

    Validates: ai-agents.md "Never invent a number"; task brief "graceful fallback".
    """
    request = chat_request()
    deps, model = make_deps(
        helper_api(),
        [
            tool_turn("get_network_facts", "t1", {"edgeIds": [EDGE_ID]}),
            text_turn(first),
            text_turn(repair),
        ],
    )
    result = run_helper_chat(request, make_token(SUB_A), CORRELATION_ID, deps, None)
    assert result.status == 200, result.body
    assert len(model.requests) <= 3
    supplied = {
        n
        for text in [
            *tool_results_text([model.requests[-1]["messages"]]),
            request["message"],
            str(request["context"]),
            *(str(request[k]) for k in ("projectId", "areaId", "networkRevisionId")),
        ]
        for n in numeric_tokens(text)
    }
    assert set(numeric_tokens(result.body["reply"])) <= supplied


# Every SumoIdSchema character (printable ASCII but "/"), so "<", ">", '"' and "\\" are generated.
_ZONE_ID = st.text(
    alphabet=st.characters(min_codepoint=0x21, max_codepoint=0x7E, exclude_characters="/"),
    min_size=1,
    max_size=40,
)
_TRIP_LINE = st.tuples(_ZONE_ID, _ZONE_ID).filter(lambda pair: pair[0] != pair[1])
_ARROW = " \u2192 "


@given(
    zones=st.none() | st.lists(_ZONE_ID, max_size=MAX_HELPER_ID_LIST),
    lines=st.none() | st.lists(_TRIP_LINE, max_size=MAX_HELPER_ID_LIST),
    zone_set=st.none() | ids("zones"),
)
def test_property_h8_map_context_shows_any_valid_zone_selection_sanitized(
    zones: list[str] | None, lines: list[tuple[str, str]] | None, zone_set: str | None
) -> None:
    """Property H8: for any valid request context with selected zones, trip lines and a zone
    set, ``map_context`` never raises, every zone and zone set id it shows is a fixed point of
    the tool-result id rule (``neutralize_id``) and equals the id sent, each trip line is exactly
    "origin → destination", and the nonce block holds no raw angle bracket.
    Validates: DC-58 (#308) "planning-agent: add the fields to map_context"; ai-agents.md
    untrusted data; task brief "IDs are user-influenced, sanitize them".
    """
    context = dict(chat_request()["context"])
    if zones is not None:
        context["selectedZoneIds"] = zones
    if lines is not None:
        context["selectedDesireLines"] = [
            {"originZoneId": o, "destinationZoneId": d} for o, d in lines
        ]
    overrides: dict[str, Any] = {"context": context}
    if zone_set is not None or zones or lines:
        overrides["zoneSetRevisionId"] = zone_set or "zones-kprop"
    parsed = parse_contract("HelperChatRequest", chat_request(**overrides))
    assert parsed.ok, parsed.issues
    wire = to_wire(parsed.value)

    block = map_context(wire)

    halves = [half for line in block["selectedTripLines"] for half in line.split(_ARROW)]
    assert len(halves) == 2 * len(block["selectedTripLines"])
    assert halves == [zone for pair in (lines or []) for zone in pair]
    assert block["selectedZoneIds"] == (zones or [])
    assert block["zoneSetRevisionId"] == wire.get("zoneSetRevisionId")
    shown = [*block["selectedZoneIds"], *halves]
    if block["zoneSetRevisionId"] is not None:
        shown.append(block["zoneSetRevisionId"])
    for value in shown:
        assert neutralize_id(value, max_chars=MAX_SUMO_ID_LENGTH) == value
    nonce = "ef" * 16
    wrapped = wrap_untrusted("map_context", block, nonce)
    body = wrapped[wrapped.index(">") + 1 : wrapped.rindex("</simtj-data")]
    assert "<" not in body and ">" not in body
    assert unwrap_untrusted(wrapped, nonce) == ("map_context", block)
    assert not any("desire" in key.lower() for key in block)
