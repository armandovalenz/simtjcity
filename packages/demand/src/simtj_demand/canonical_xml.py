"""Canonical XML for the demand artifacts (design "Canonical XML", requirements 2.1, 2.3, 7.4).

The canonical form drops everything that differs between machines or runs: comments, processing
instructions, root attributes, ``xsi`` attributes and whitespace text. Numbers stay the strings SUMO
wrote. Parsing refuses DTDs, so no entity can be declared or expanded.
"""

from __future__ import annotations

from collections.abc import Mapping
from decimal import Decimal
from xml.etree import ElementTree as ET  # noqa: S405 - parser below refuses DTDs and entities
from xml.etree.ElementTree import Element
from xml.parsers import expat as expat_module  # noqa: S408 - parser below refuses DTDs and entities

from simtj_contracts import VEHICLE_CLASSES

ROUTES_LEADING_COMMENT = "SYNTHETIC_DEMAND: generated, not observed"
XML_DECLARATION = b'<?xml version="1.0" encoding="UTF-8"?>\n'
_INDENT = "    "
_XSI_NS = "{http://www.w3.org/2001/XMLSchema-instance}"

_ATTR_ESCAPES = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;",
    "\t": "&#9;",
    "\n": "&#10;",
    "\r": "&#13;",
}
_TEXT_ESCAPES = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;",
    "\r": "&#13;",
}


class _DtdRefused(ValueError):
    """Raised when an input declares a DTD or an entity."""


def _escape(value: str, table: Mapping[str, str]) -> str:
    return "".join(table.get(ch, ch) for ch in value)


def _refuse(*_args: object) -> None:
    raise _DtdRefused("XML input must not declare a DTD or an entity")


def parse_xml(raw: bytes) -> Element:
    """Parse ``raw`` with an expat parser that refuses DTDs and entity declarations."""
    builder = ET.TreeBuilder()
    expat = expat_module.ParserCreate(namespace_separator=" ")

    def qualify(name: str) -> str:
        namespace, _, local = name.rpartition(" ")
        return f"{{{namespace}}}{local}" if namespace else local

    def start(name: str, attrs: dict[str, str]) -> None:
        builder.start(qualify(name), {qualify(k): v for k, v in attrs.items()})

    expat.StartElementHandler = start
    expat.EndElementHandler = lambda name: builder.end(qualify(name))
    expat.CharacterDataHandler = builder.data
    expat.StartDoctypeDeclHandler = _refuse
    expat.EntityDeclHandler = _refuse
    expat.NotationDeclHandler = _refuse
    try:
        expat.Parse(raw, True)  # noqa: FBT003 - expat's own signature
    except expat_module.ExpatError as exc:
        raise ValueError(
            f"XML input is not well-formed: {expat_module.ErrorString(exc.code)}"
        ) from exc
    return builder.close()


def _write(element: Element, depth: int, out: list[str]) -> None:
    pad = _INDENT * depth
    attrs = "".join(
        f' {name}="{_escape(value, _ATTR_ESCAPES)}"'
        for name, value in element.attrib.items()
        if not name.startswith(_XSI_NS)
    )
    children = list(element)
    text = (element.text or "").strip()
    if not children:
        if text:
            out.append(
                f"{pad}<{element.tag}{attrs}>{_escape(text, _TEXT_ESCAPES)}</{element.tag}>\n"
            )
        else:
            out.append(f"{pad}<{element.tag}{attrs}/>\n")
        return
    out.append(f"{pad}<{element.tag}{attrs}>\n")
    for child in children:
        _write(child, depth + 1, out)
    out.append(f"{pad}</{element.tag}>\n")


def canonical_xml(root: Element, *, leading_comment: str | None = None) -> bytes:
    """UTF-8, LF line ends, 4-space indent, one element per line, attributes in source order.

    Root attributes, ``xsi`` attributes, comments, processing instructions and whitespace text are
    dropped. ``leading_comment`` becomes the root's first child.
    """
    out: list[str] = []
    if leading_comment is not None and ("--" in leading_comment or leading_comment.endswith("-")):
        raise ValueError("a comment must not contain '--' or end with '-'")
    children = list(root)
    out.append(f"<{root.tag}")
    if not children and leading_comment is None:
        out.append("/>\n")
        return XML_DECLARATION + "".join(out).encode("utf-8")
    out.append(">\n")
    if leading_comment is not None:
        out.append(f"{_INDENT}<!-- {leading_comment} -->\n")
    for child in children:
        _write(child, 1, out)
    out.append(f"</{root.tag}>\n")
    return XML_DECLARATION + "".join(out).encode("utf-8")


def canonicalize_trips(
    raw_by_class: Mapping[str, bytes], alias_to_zone: Mapping[str, str]
) -> bytes:
    """Merge the od2trips outputs of all classes into one canonical ``<routes>`` trips file.

    ``fromTaz``/``toTaz`` aliases are mapped to ``zoneId``. Trips are sorted by
    ``(Decimal(depart), id)``. An alias without a mapping is an error, never passed through.
    """
    trips: list[Element] = []
    for vehicle_class in sorted(raw_by_class, key=_class_order):
        for trip in parse_xml(raw_by_class[vehicle_class]):
            if not isinstance(trip.tag, str):
                continue
            for name in ("fromTaz", "toTaz"):
                if name in trip.attrib:
                    alias = trip.attrib[name]
                    if alias not in alias_to_zone:
                        raise ValueError(f"unknown zone alias in {name}")
                    trip.attrib[name] = alias_to_zone[alias]
            trips.append(trip)
    trips.sort(key=lambda t: (Decimal(t.attrib["depart"]), t.attrib["id"]))
    root = Element("routes")
    root.extend(trips)
    return canonical_xml(root)


def canonicalize_routes(raw: bytes) -> bytes:
    """Canonical ``routes.rou.xml``: ``<vehicle>`` elements in router order, labeled synthetic."""
    source = parse_xml(raw)
    root = Element("routes")
    root.extend(child for child in source if child.tag == "vehicle")
    return canonical_xml(root, leading_comment=ROUTES_LEADING_COMMENT)


def _class_order(vehicle_class: str) -> int:
    return (
        VEHICLE_CLASSES.index(vehicle_class)
        if vehicle_class in VEHICLE_CLASSES
        else len(VEHICLE_CLASSES)
    )
