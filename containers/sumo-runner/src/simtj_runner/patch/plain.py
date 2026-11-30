"""netconvert plain XML as frozen dataclasses (design "Patch_Applier", task 13.1).

``netconvert --plain-output-prefix p --plain-output.lanes true`` writes ``p.nod.xml``,
``p.edg.xml``, ``p.con.xml``, ``p.tll.xml`` and ``p.typ.xml``. ``parse_plain`` reads them into a
``PlainNetwork``; ``write_plain`` writes them back in the canonical form of
``simtj_demand.canonical_xml`` (UTF-8, LF, 4-space indent, attributes in source order). Every
attribute and child element is kept in source order, so an element nobody edits comes back
byte for byte, and attributes this module does not know survive a round trip.

Nothing here runs a tool or touches a file: it is bytes in, bytes out.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field, replace
from typing import Final, Self
from xml.etree.ElementTree import Element

from simtj_demand.canonical_xml import canonical_xml, parse_xml

Attrs = tuple[tuple[str, str], ...]


class PlainFormatError(ValueError):
    """The bytes are not a plain-XML file this module understands. Content is never echoed."""


@dataclass(frozen=True)
class Elem:
    """A generic XML element: tag, ordered attributes, ordered children."""

    tag: str
    attrs: Attrs = ()
    children: tuple[Elem, ...] = ()

    def get(self, name: str, default: str | None = None) -> str | None:
        for key, value in self.attrs:
            if key == name:
                return value
        return default

    def require(self, name: str) -> str:
        value = self.get(name)
        if value is None:
            raise PlainFormatError(f"<{self.tag}> lacks the attribute {name}")
        return value

    def with_attr(self, name: str, value: str) -> Self:
        """Set ``name`` in place when present, else append it."""
        if any(key == name for key, _ in self.attrs):
            return replace(self, attrs=tuple((k, value if k == name else v) for k, v in self.attrs))
        return replace(self, attrs=(*self.attrs, (name, value)))

    def without_attr(self, name: str) -> Self:
        return replace(self, attrs=tuple((k, v) for k, v in self.attrs if k != name))

    def with_children(self, children: Iterable[Elem]) -> Self:
        return replace(self, children=tuple(children))


@dataclass(frozen=True)
class PlainNode(Elem):
    @property
    def id(self) -> str:
        return self.require("id")

    @property
    def tl_id(self) -> str | None:
        """The traffic-light program ID of a signalized node: its ``tl`` or, else, its own ID."""
        node_type = self.get("type", "")
        if (node_type or "").startswith("traffic_light"):
            return self.get("tl") or self.id
        return self.get("tl")


@dataclass(frozen=True)
class PlainLane(Elem):
    @property
    def index(self) -> int:
        return int(self.require("index"))


@dataclass(frozen=True)
class PlainEdge(Elem):
    @property
    def id(self) -> str:
        return self.require("id")

    @property
    def from_node(self) -> str:
        return self.require("from")

    @property
    def to_node(self) -> str:
        return self.require("to")

    @property
    def shape(self) -> str | None:
        return self.get("shape")

    @property
    def lanes(self) -> tuple[PlainLane, ...]:
        return tuple(c for c in self.children if isinstance(c, PlainLane))


@dataclass(frozen=True)
class PlainConnection(Elem):
    @property
    def from_edge(self) -> str:
        return self.require("from")

    @property
    def to_edge(self) -> str:
        return self.require("to")


@dataclass(frozen=True)
class PlainCrossing(Elem):
    @property
    def node(self) -> str:
        return self.require("node")


@dataclass(frozen=True)
class PlainPhase(Elem):
    @property
    def duration(self) -> str:
        return self.require("duration")

    @property
    def state(self) -> str:
        return self.require("state")


@dataclass(frozen=True)
class PlainTlLogic(Elem):
    @property
    def id(self) -> str:
        return self.require("id")

    @property
    def phases(self) -> tuple[PlainPhase, ...]:
        return tuple(c for c in self.children if isinstance(c, PlainPhase))


@dataclass(frozen=True)
class PlainRoundabout(Elem):
    @property
    def edge_ids(self) -> tuple[str, ...]:
        return tuple((self.get("edges") or "").split())


_CLASS_BY_TAG: Final[dict[str, Callable[..., Elem]]] = {
    "node": PlainNode,
    "edge": PlainEdge,
    "lane": PlainLane,
    "connection": PlainConnection,
    "crossing": PlainCrossing,
    "phase": PlainPhase,
    "tlLogic": PlainTlLogic,
    "roundabout": PlainRoundabout,
}


@dataclass(frozen=True)
class PlainNetwork:
    """The five plain files of one network. ``tl_connections`` are the ``<connection>`` elements
    of the tll file (they carry ``tl`` and ``linkIndex``); ``connections`` are those of the
    con file."""

    location: Elem | None = None
    nodes: tuple[PlainNode, ...] = ()
    edges: tuple[PlainEdge, ...] = ()
    roundabouts: tuple[PlainRoundabout, ...] = ()
    connections: tuple[PlainConnection, ...] = ()
    crossings: tuple[PlainCrossing, ...] = ()
    tl_logics: tuple[PlainTlLogic, ...] = ()
    tl_connections: tuple[PlainConnection, ...] = ()
    types: tuple[Elem, ...] = ()
    has_types_file: bool = field(default=True, compare=False)

    def edge_by_id(self) -> dict[str, PlainEdge]:
        return {edge.id: edge for edge in self.edges}

    def node_by_id(self) -> dict[str, PlainNode]:
        return {node.id: node for node in self.nodes}

    def tl_logic_by_id(self) -> dict[str, PlainTlLogic]:
        """One tlLogic per ID. With several programs, the lowest ``programID`` in sorted
        order wins, the same program network prep (geoprep) names ``phase-<i>`` from."""
        chosen: dict[str, PlainTlLogic] = {}
        for tl in sorted(self.tl_logics, key=lambda t: t.get("programID") or "0"):
            chosen.setdefault(tl.id, tl)
        return chosen


@dataclass(frozen=True)
class PlainFiles:
    """The bytes of the plain files (``typ`` is optional: types may come from netconvert)."""

    nod: bytes
    edg: bytes
    con: bytes
    tll: bytes
    typ: bytes | None = None


# --- parsing -----------------------------------------------------------------------------


def _build(element: Element) -> Elem:
    if not isinstance(element.tag, str):
        raise PlainFormatError("unexpected XML node")
    maker = _CLASS_BY_TAG.get(element.tag, Elem)
    children = tuple(_build(child) for child in element)
    attrs: Attrs = tuple(element.attrib.items())
    if maker is Elem:
        return Elem(element.tag, attrs, children)
    return maker(element.tag, attrs, children)


def elem_from_xml(element: Element) -> Elem:
    """A parsed element as a typed ``Elem`` (children and attributes in source order)."""
    return _build(element)


def _root(raw: bytes, expected: str) -> Element:
    try:
        root = parse_xml(raw)
    except ValueError as error:
        raise PlainFormatError("plain XML is not well-formed or declares a DTD") from error
    if root.tag != expected:
        raise PlainFormatError(f"expected a <{expected}> file")
    return root


def _only(root: Element, allowed: set[str]) -> list[Elem]:
    items = [_build(child) for child in root]
    for item in items:
        if item.tag not in allowed:
            raise PlainFormatError(f"unexpected <{item.tag}> in a plain file")
    return items


def parse_plain(files: PlainFiles) -> PlainNetwork:
    """Parse the plain files. An unknown top-level element is an error, never dropped."""
    location: Elem | None = None
    nodes = _only(_root(files.nod, "nodes"), {"location", "node"})
    edges = _only(_root(files.edg, "edges"), {"location", "edge", "roundabout"})
    cons = _only(_root(files.con, "connections"), {"connection", "crossing"})
    tlls = _only(_root(files.tll, "tlLogics"), {"tlLogic", "connection"})
    for item in nodes:
        if item.tag == "location":
            location = item
    types: tuple[Elem, ...] = ()
    if files.typ is not None:
        types = tuple(_only(_root(files.typ, "types"), {"type"}))
    return PlainNetwork(
        location=location,
        nodes=tuple(i for i in nodes if isinstance(i, PlainNode)),
        edges=tuple(i for i in edges if isinstance(i, PlainEdge)),
        roundabouts=tuple(i for i in edges if isinstance(i, PlainRoundabout)),
        connections=tuple(i for i in cons if isinstance(i, PlainConnection)),
        crossings=tuple(i for i in cons if isinstance(i, PlainCrossing)),
        tl_logics=tuple(i for i in tlls if isinstance(i, PlainTlLogic)),
        tl_connections=tuple(i for i in tlls if isinstance(i, PlainConnection)),
        types=types,
        has_types_file=files.typ is not None,
    )


# --- writing -----------------------------------------------------------------------------


def _to_element(elem: Elem) -> Element:
    node = Element(elem.tag)
    node.attrib.update(elem.attrs)
    node.extend(_to_element(child) for child in elem.children)
    return node


def write_xml_file(root_tag: str, items: Sequence[Elem]) -> bytes:
    root = Element(root_tag)
    root.extend(_to_element(item) for item in items)
    return canonical_xml(root)


def write_plain(net: PlainNetwork) -> PlainFiles:
    """Canonical bytes of the plain files; ``parse_plain(write_plain(n))`` equals ``n``."""
    head: list[Elem] = [net.location] if net.location is not None else []
    return PlainFiles(
        nod=write_xml_file("nodes", [*head, *net.nodes]),
        edg=write_xml_file("edges", [*head, *net.edges, *net.roundabouts]),
        con=write_xml_file("connections", [*net.connections, *net.crossings]),
        tll=write_xml_file("tlLogics", [*net.tl_logics, *net.tl_connections]),
        typ=write_xml_file("types", net.types) if net.has_types_file else None,
    )


def parse_xml_elements(raw: bytes) -> tuple[Elem, ...]:
    """The child elements of any XML document's root, as typed ``Elem`` values."""
    try:
        root = parse_xml(raw)
    except ValueError as error:
        raise PlainFormatError("XML is not well-formed or declares a DTD") from error
    return tuple(_build(child) for child in root)


# --- shape helpers -----------------------------------------------------------------------


def reverse_shape(shape: str) -> str:
    """The same polyline in the opposite order; every point stays textually unchanged."""
    return " ".join(reversed(shape.split()))
