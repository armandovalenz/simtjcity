from xml.etree import ElementTree as ET  # noqa: S405 - parsing bytes this test generated

from hypothesis import given
from hypothesis import strategies as st

from simtj_demand.canonical_xml import (
    ROUTES_LEADING_COMMENT,
    canonical_xml,
    canonicalize_routes,
    parse_xml,
)

NAMES = st.sampled_from(["a", "b", "vehicle", "route", "trip", "x-y"])
ATTR_NAMES = st.sampled_from(["id", "depart", "edges", "type", "from", "to"])
VALUES = st.text(
    alphabet=st.one_of(
        st.characters(blacklist_categories=("Cs", "Cc", "Cn")),
        st.sampled_from("&<>\"'\t\n"),
    ),
    max_size=12,
)
ATTRS = st.dictionaries(ATTR_NAMES, VALUES, max_size=3)
COMMENT_TEXT = st.text(alphabet="abcXYZ019 /:._", min_size=0, max_size=30)
WHITESPACE = st.text(alphabet=" \t\n\r", max_size=4)

Node = tuple[str, dict[str, str], list]
LEAF = st.tuples(NAMES, ATTRS, st.just([]))
TREES = st.recursive(
    LEAF, lambda children: st.tuples(NAMES, ATTRS, st.lists(children, max_size=3)), max_leaves=8
)


def _attr(value: str) -> str:
    table = {"&": "&amp;", "<": "&lt;", '"': "&quot;", "\t": "&#9;", "\n": "&#10;"}
    return "".join(table.get(ch, ch) for ch in value)


def _render(node: Node, decor: tuple[str, str] | None) -> str:
    """Bare when ``decor`` is None; otherwise whitespace, comments and PIs between the parts."""
    name, attrs, children = node
    attr_text = "".join(f' {k}="{_attr(v)}"' for k, v in attrs.items())
    if decor is None:
        if not children:
            return f"<{name}{attr_text}/>"
        return f"<{name}{attr_text}>" + "".join(_render(c, None) for c in children) + f"</{name}>"
    ws, comment = decor
    noise = f"{ws}<!--{comment}-->{ws}<?pi data?>{ws}"
    inner = "".join(noise + _render(c, decor) for c in children) + noise
    return f"<{name}{attr_text}>{inner}</{name}>"


XSI = (
    ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"'
    ' xsi:noNamespaceSchemaLocation="http://sumo.dlr.de/xsd/routes_file.xsd"'
)


@st.composite
def bare_and_decorated(draw: st.DrawFn) -> tuple[bytes, bytes]:
    tree = draw(TREES)
    ws = draw(WHITESPACE)
    comment = draw(COMMENT_TEXT)
    header = draw(COMMENT_TEXT)
    root_attrs = draw(ATTRS)
    name = tree[0]
    decorated_root = _render((name, {}, tree[2]), (ws, comment))
    extra = "".join(f' {k}="{_attr(v)}"' for k, v in root_attrs.items())
    decorated_root = decorated_root.replace(f"<{name}>", f"<{name}{extra}{XSI}>", 1)
    decorated = (
        f'<?xml version="1.0" encoding="UTF-8"?>\n<!-- {header} date host /abs/path -->\n'
        f"<?pi before?>{decorated_root}<!-- after -->\n"
    )
    # The bare root carries the same non-root structure but no attributes of its own.
    bare_root = _render((name, {}, tree[2]), None)
    return bare_root.encode(), decorated.encode()


@given(pair=bare_and_decorated(), leading=st.one_of(st.none(), COMMENT_TEXT))
def test_property_12_canonical_xml_ignores_machine_specific_content(
    pair: tuple[bytes, bytes], leading: str | None
) -> None:
    """Feature: synthetic-demand, Property 12: Canonical XML is independent of machine-specific
    content.
    Validates: Requirements 2.3, 7.4
    """
    bare, decorated = pair
    if leading is not None:
        leading = leading.strip("-") or None
    out_bare = canonical_xml(parse_xml(bare), leading_comment=leading)
    out_decorated = canonical_xml(parse_xml(decorated), leading_comment=leading)
    assert out_decorated == out_bare
    # Idempotent.
    assert canonical_xml(parse_xml(out_bare), leading_comment=leading) == out_bare
    # No comment other than the optional leading one.
    assert out_bare.count(b"<!--") == (0 if leading is None else 1)
    assert b"<?pi" not in out_bare
    assert b"xsi" not in out_bare


@given(pair=bare_and_decorated())
def test_property_12_routes_start_with_the_synthetic_comment(pair: tuple[bytes, bytes]) -> None:
    """Feature: synthetic-demand, Property 12 (canonicalize_routes).
    Validates: Requirements 2.3, 7.4
    """
    bare, decorated = pair
    wrap = b"<routes>" + bare + b"</routes>"
    wrap_decorated = (
        b'<routes xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
        b'<!-- host --><vType id="dropped"/>'
        + decorated.split(b"?>", 1)[1].split(b"\n", 1)[1]
        + b"</routes>"
    ).replace(b"<?pi before?>", b"")
    # Only <vehicle> children survive; the comparison runs on the survivors.
    out = canonicalize_routes(wrap)
    out_decorated = canonicalize_routes(wrap_decorated)
    for data in (out, out_decorated):
        builder = ET.TreeBuilder(insert_comments=True)
        parser = ET.XMLParser(target=builder)
        parser.feed(data)
        root = parser.close()
        first = root[0]
        assert first.tag is ET.Comment
        assert first.text == f" {ROUTES_LEADING_COMMENT} "
        assert data.count(b"<!--") == 1
        assert canonicalize_routes(data) == data
