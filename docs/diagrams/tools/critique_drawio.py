#!/usr/bin/env python3
"""Quality critique for .drawio files that use the AWS Architecture Icons (aws4).

Enforces the machine-decidable parts of
.kiro/skills/drawio-aws-quality-critique/SKILL.md.

    python3 docs/diagrams/tools/critique_drawio.py <file.drawio> [...]

Exit code 0 when every page passes, 1 on any failure, 2 on an internal error.

The distinctive check is COLLIDE: aws4 icons are fixed 60x60 tiles whose label
renders *below* the tile and is usually wider than it, so a plain x/y/w/h
overlap test misses the collisions that actually make the diagram unreadable.
Every geometry check here uses the effective footprint instead.
"""

from __future__ import annotations

import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ICON = 60.0
MIN_H_PITCH = 160.0
MIN_V_PITCH = 150.0
MIN_CLEARANCE = 20.0
GROUP_PAD = 20.0
MAX_LABEL_LINES = 2
MAX_LABEL_CHARS = 26
MAX_EDGES_PER_PAGE = 35
GRID = 10

CHAR_W = 0.55  # label width per character, relative to font size
LINE_H = 1.40  # label line height, relative to font size

# Names confirmed present in the upstream aws4 stencil set.
KNOWN_STENCILS = {
    # resource icons
    "api_gateway",
    "bedrock",
    "bedrock_agentcore",
    "budgets_2",
    "certificate_manager_3",
    "cloudfront",
    "cloudwatch_2",
    "cognito",
    "dynamodb",
    "ec2",
    "ecr",
    "ecs",
    "eventbridge",
    "fargate",
    "identity_and_access_management",
    "iot_core",
    "lambda",
    "rds",
    "s3",
    "simple_email_service",
    "sns",
    "sqs",
    "step_functions",
    "systems_manager",
    "vpc",
    # dedicated shapes
    "user",
    "users",
    "mobile_client",
    "corporate_data_center",
    "lambda_function",
    "resourceIcon",
    "productIcon",
    "group",
    # group icons
    "group_aws_cloud_alt",
    "group_region",
    "group_vpc",
    "group_security_group",
}

AWS_FILLS = {
    "#D05C17",
    "#277116",
    "#3334B9",
    "#5A30B5",
    "#C7131F",
    "#BC1356",
    "#116D5B",
    "#232F3E",
}


def style_dict(style: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for part in (style or "").split(";"):
        if "=" in part:
            k, _, v = part.partition("=")
            out[k.strip()] = v.strip()
        elif part.strip():
            out[part.strip()] = ""
    return out


def plain(text: str) -> str:
    text = re.sub(r"<br\s*/?>", "\n", text or "")
    text = re.sub(r"<[^>]+>", "", text)
    return text.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")


def label_lines(value: str) -> list[str]:
    return [ln for ln in plain(value).split("\n") if ln.strip()]


def footprint(cell: ET.Element) -> tuple[float, float, float, float] | None:
    """Union of the shape rect and its label block, in parent coordinates."""
    geo = cell.find("mxGeometry")
    if geo is None:
        return None
    try:
        x = float(geo.get("x", 0))
        y = float(geo.get("y", 0))
        w = float(geo.get("width", 0))
        h = float(geo.get("height", 0))
    except (TypeError, ValueError):
        return None

    st = style_dict(cell.get("style", ""))
    lines = label_lines(cell.get("value", ""))
    if not lines or st.get("verticalLabelPosition") != "bottom":
        return (x, y, w, h)

    try:
        fs = float(st.get("fontSize", 12))
    except ValueError:
        fs = 12.0
    lh = len(lines) * fs * LINE_H + 4
    lw = max(len(ln) for ln in lines) * fs * CHAR_W
    cx = x + w / 2
    left = min(x, cx - lw / 2)
    right = max(x + w, cx + lw / 2)
    return (left, y, right - left, h + lh)


def clear(a, b, gap: float) -> bool:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    return ax + aw + gap <= bx or bx + bw + gap <= ax or ay + ah + gap <= by or by + bh + gap <= ay


class Report:
    def __init__(self) -> None:
        self.rows: list[tuple[str, str, str]] = []

    def fail(self, page: str, code: str, msg: str) -> None:
        self.rows.append((page, code, msg))

    @property
    def ok(self) -> bool:
        return not self.rows


def check_page(diagram: ET.Element, rep: Report) -> None:
    page = diagram.get("name") or diagram.get("id") or "?"
    model = diagram.find("mxGraphModel")
    if model is None:
        rep.fail(page, "STRUCT", "no mxGraphModel")
        return
    root = model.find("root")
    if root is None:
        rep.fail(page, "STRUCT", "no root")
        return

    cells = root.findall("mxCell") + root.findall("object")
    by_id: dict[str, ET.Element] = {}

    # --- structure -------------------------------------------------------
    if model.get("background") != "none":
        rep.fail(page, "STRUCT", 'mxGraphModel needs background="none"')

    ids = [c.get("id") for c in cells]
    for cid in {i for i in ids if ids.count(i) > 1}:
        rep.fail(page, "STRUCT", f"duplicate id {cid}")
    for c in cells:
        by_id[c.get("id")] = c
    for req in ("0", "1"):
        if req not in by_id:
            rep.fail(page, "STRUCT", f"missing reserved cell id={req}")
    layers = [c for c in cells if c.get("parent") == "0" and c.get("id") != "0"]
    if len(layers) < 2:
        rep.fail(page, "STRUCT", f"needs >=2 layers, found {len(layers)}")

    edges = [c for c in cells if c.get("edge") == "1"]
    verts = [c for c in cells if c.get("vertex") == "1"]

    for c in cells:
        for attr in ("parent", "source", "target"):
            ref = c.get(attr)
            if ref and ref not in by_id:
                rep.fail(page, "STRUCT", f"{c.get('id')}: {attr}={ref} missing")
        if c.get("source") and by_id.get(c.get("source"), ET.Element("x")).get("vertex") != "1":
            rep.fail(page, "STRUCT", f"{c.get('id')}: source is not a vertex")
    for e in edges:
        if e.find("mxGeometry") is None:
            rep.fail(page, "STRUCT", f"{e.get('id')}: edge needs mxGeometry child")

    if len(edges) > MAX_EDGES_PER_PAGE:
        rep.fail(
            page,
            "DENSITY",
            f"{len(edges)} edges on one page (max {MAX_EDGES_PER_PAGE}); split the page",
        )

    # --- stencil names ---------------------------------------------------
    for c in cells:
        for name in re.findall(
            r"(?:resIcon|grIcon|prIcon|shape)=mxgraph\.aws4\.([A-Za-z0-9_]+)", c.get("style", "")
        ):
            if name not in KNOWN_STENCILS:
                rep.fail(page, "STENCIL", f"{c.get('id')}: unknown aws4 name '{name}'")

    # --- per-vertex style and geometry ----------------------------------
    for v in verts:
        vid = v.get("id")
        st = style_dict(v.get("style", ""))
        is_aws = "mxgraph.aws4." in v.get("style", "")
        is_icon = st.get("shape") == "mxgraph.aws4.resourceIcon"
        geo = v.find("mxGeometry")

        if geo is None:
            rep.fail(page, "GEOM", f"{vid}: vertex has no mxGeometry")
            continue
        for k in ("x", "y"):
            raw = geo.get(k)
            if raw is None:
                continue
            try:
                val = float(raw)
            except ValueError:
                rep.fail(page, "GRID", f"{vid}: {k}={raw!r} not numeric")
                continue
            if val % GRID:
                rep.fail(page, "GRID", f"{vid}: {k}={val:g} not a multiple of {GRID}")

        if is_aws and "shadow" in st and st["shadow"] != "0":
            rep.fail(page, "SHADOW", f"{vid}: shadow on an aws4 cell (AWS override)")
        if is_icon:
            if st.get("strokeColor") != "#ffffff":
                rep.fail(
                    page,
                    "ICONSTROKE",
                    f"{vid}: resourceIcon needs strokeColor=#ffffff, got {st.get('strokeColor')}",
                )
            if st.get("gradientDirection") != "north":
                rep.fail(page, "ICONGRAD", f"{vid}: resourceIcon needs gradientDirection=north")
            if st.get("fillColor") not in AWS_FILLS:
                rep.fail(
                    page,
                    "PALETTE",
                    f"{vid}: fillColor {st.get('fillColor')} is not an AWS category colour",
                )
            try:
                if float(geo.get("width", 0)) != ICON or float(geo.get("height", 0)) != ICON:
                    rep.fail(page, "ICONSIZE", f"{vid}: aws4 icon must be 60x60")
            except (TypeError, ValueError):
                rep.fail(page, "ICONSIZE", f"{vid}: unreadable icon size")

        lines = label_lines(v.get("value", ""))
        if lines and st.get("html") != "1":
            rep.fail(page, "HTML", f"{vid}: labelled cell needs html=1")
        if lines and "fontColor" not in st:
            rep.fail(page, "FONTCOLOR", f"{vid}: labelled cell needs an explicit fontColor")
        # The 2-line / 26-char cap is about labels rendered *outside* a fixed
        # 60x60 tile, where the text drives the footprint. A group header is
        # laid out inside its own container and is exempt.
        if is_icon and lines:
            if len(lines) > MAX_LABEL_LINES:
                rep.fail(
                    page, "LABEL", f"{vid}: label has {len(lines)} lines (max {MAX_LABEL_LINES})"
                )
            long = [ln for ln in lines if len(ln) > MAX_LABEL_CHARS]
            if long:
                rep.fail(
                    page,
                    "LABEL",
                    f"{vid}: label line {len(long[0])} chars "
                    f"(max {MAX_LABEL_CHARS}): {long[0][:34]!r}",
                )
        if lines:
            try:
                if float(st.get("fontSize", 12)) < 10:
                    rep.fail(page, "FONTSIZE", f"{vid}: vertex font below 10pt")
            except ValueError:
                pass

    # --- edge style ------------------------------------------------------
    for e in edges:
        eid = e.get("id")
        st = style_dict(e.get("style", ""))
        if st.get("rounded") != "1":
            rep.fail(page, "EDGE", f"{eid}: needs rounded=1")
        if "jettySize" not in st:
            rep.fail(page, "EDGE", f"{eid}: needs jettySize=auto")
        if "jumpStyle" not in st:
            rep.fail(page, "EDGE", f"{eid}: needs jumpStyle=arc for crossings")
        try:
            if float(st.get("strokeWidth", 1)) < 1:
                rep.fail(page, "EDGE", f"{eid}: strokeWidth below 1")
        except ValueError:
            pass
        if label_lines(e.get("value", "")):
            if "labelBackgroundColor" not in st:
                rep.fail(page, "EDGELABEL", f"{eid}: labelled edge needs labelBackgroundColor")
            try:
                if float(st.get("fontSize", 11)) < 9:
                    rep.fail(page, "EDGELABEL", f"{eid}: edge label below 9pt")
            except ValueError:
                pass

    # --- footprint collision and containment -----------------------------
    siblings: dict[str, list[ET.Element]] = {}
    for v in verts:
        siblings.setdefault(v.get("parent"), []).append(v)

    for parent, group in siblings.items():
        pcell = by_id.get(parent)
        pfp = footprint(pcell) if pcell is not None and pcell.get("vertex") == "1" else None

        for v in group:
            fp = footprint(v)
            if fp is None:
                continue
            if pfp is not None:
                px, py, pw, ph = pfp
                if fp[0] < GROUP_PAD - 0.5 or fp[1] < 0:
                    rep.fail(
                        page,
                        "PAD",
                        f"{v.get('id')}: inside {parent} with <{GROUP_PAD:g}px left/top padding",
                    )
                if fp[0] + fp[2] > pw - GROUP_PAD + 0.5 or fp[1] + fp[3] > ph - GROUP_PAD + 0.5:
                    rep.fail(
                        page,
                        "ESCAPE",
                        f"{v.get('id')}: footprint escapes {parent} "
                        f"({fp[0] + fp[2]:.0f}x{fp[1] + fp[3]:.0f} in {pw:.0f}x{ph:.0f})",
                    )

        for i in range(len(group)):
            for j in range(i + 1, len(group)):
                a, b = group[i], group[j]
                if "container=1" in (a.get("style") or "") and "container=1" in (
                    b.get("style") or ""
                ):
                    gap = 0.0  # adjacent containers may touch
                else:
                    gap = MIN_CLEARANCE
                fa, fb = footprint(a), footprint(b)
                if not fa or not fb:
                    continue
                if not clear(fa, fb, gap):
                    rep.fail(
                        page,
                        "COLLIDE",
                        f"{a.get('id')} / {b.get('id')} footprints within {gap:g}px in {parent}",
                    )

        # pitch between icon centres on the same row or column
        icons = [
            v
            for v in group
            if style_dict(v.get("style", "")).get("shape") == "mxgraph.aws4.resourceIcon"
        ]
        for i in range(len(icons)):
            for j in range(i + 1, len(icons)):
                ga = icons[i].find("mxGeometry")
                gb = icons[j].find("mxGeometry")
                try:
                    ax, ay = float(ga.get("x")), float(ga.get("y"))
                    bx, by = float(gb.get("x")), float(gb.get("y"))
                except (TypeError, ValueError, AttributeError):
                    continue
                if ay == by and abs(ax - bx) < MIN_H_PITCH:
                    rep.fail(
                        page,
                        "PITCH",
                        f"{icons[i].get('id')} / {icons[j].get('id')}: "
                        f"horizontal pitch {abs(ax - bx):.0f} < {MIN_H_PITCH:.0f}",
                    )
                if ax == bx and abs(ay - by) < MIN_V_PITCH:
                    rep.fail(
                        page,
                        "PITCH",
                        f"{icons[i].get('id')} / {icons[j].get('id')}: "
                        f"vertical pitch {abs(ay - by):.0f} < {MIN_V_PITCH:.0f}",
                    )

    # --- page bounds ------------------------------------------------------
    try:
        pw = float(model.get("pageWidth"))
        ph = float(model.get("pageHeight"))
    except (TypeError, ValueError):
        rep.fail(page, "STRUCT", "pageWidth / pageHeight missing")
        return
    for v in verts:
        if (
            v.get("parent") not in ("1",)
            and by_id.get(v.get("parent"), ET.Element("x")).get("vertex") == "1"
        ):
            continue
        fp = footprint(v)
        if fp and (fp[0] < 0 or fp[1] < 0 or fp[0] + fp[2] > pw or fp[1] + fp[3] > ph):
            rep.fail(page, "BOUNDS", f"{v.get('id')}: footprint outside the {pw:.0f}x{ph:.0f} page")

    # --- edge labels over shapes -----------------------------------------
    tops = [
        v
        for v in verts
        if v.get("parent") == "1"
        or by_id.get(v.get("parent"), ET.Element("x")).get("vertex") != "1"
    ]
    del tops  # absolute label position is unknown without layout; left to (eye) review


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print(__doc__)
        return 2
    rep = Report()
    for path in argv[1:]:
        p = Path(path)
        try:
            tree = ET.parse(p)
        except ET.ParseError as exc:
            print(f"FAIL {p}: XML does not parse: {exc}")
            return 1
        root = tree.getroot()
        if root.tag != "mxfile":
            rep.fail(str(p), "STRUCT", "root element is not <mxfile>")
        pages = root.findall("diagram")
        if not pages:
            rep.fail(str(p), "STRUCT", "no <diagram> page")
        for d in pages:
            check_page(d, rep)

        if rep.ok:
            print(f"PASS {p} — {len(pages)} page(s)")
            for d in pages:
                r = d.find("mxGraphModel/root")
                n_v = len([c for c in r.findall("mxCell") if c.get("vertex") == "1"])
                n_e = len([c for c in r.findall("mxCell") if c.get("edge") == "1"])
                print(f"     {d.get('name')}: {n_v} vertices, {n_e} edges")

    if not rep.ok:
        by_page: dict[str, list[tuple[str, str]]] = {}
        for pg, code, msg in rep.rows:
            by_page.setdefault(pg, []).append((code, msg))
        for pg, rows in by_page.items():
            print(f"\nFAIL {pg} — {len(rows)} issue(s)")
            for code, msg in rows:
                print(f"  {code:11s} {msg}")
        print(f"\n{len(rep.rows)} issue(s) total")
        return 1
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv))
    except Exception as exc:  # noqa: BLE001
        print(f"internal error: {exc}", file=sys.stderr)
        sys.exit(2)
