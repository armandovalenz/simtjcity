#!/usr/bin/env python3
"""Routing verification from .kiro/skills/drawio-aws-quality-critique/SKILL.md.

    python3 docs/diagrams/tools/check_routing.py docs/diagrams/<file>.drawio

critique_drawio.py reads edge style only. This walks every edge polyline (the
exit port, each <mxPoint> waypoint, the entry port) against the absolute
footprint of every non-container vertex and reports crossings. Edges without
waypoints are checked as the straight segment between their ports, so they
must be axis-aligned (the generator guarantees it).
"""

import sys
import xml.etree.ElementTree as ET
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from critique_drawio import footprint, style_dict  # noqa: E402


def main(path: str) -> int:
    root = ET.parse(path).getroot()
    bad = 0
    for d in root.findall("diagram"):
        r = d.find("mxGraphModel/root")
        cells = {c.get("id"): c for c in r.findall("mxCell")}

        def absxy(cid):
            x = y = 0.0
            cur = cells.get(cid)
            while cur is not None and cur.get("vertex") == "1":
                g = cur.find("mxGeometry")
                if g is None:
                    break
                x += float(g.get("x", 0))
                y += float(g.get("y", 0))
                cur = cells.get(cur.get("parent"))
            return x, y

        def rect(cid):
            c = cells[cid]
            g = c.find("mxGeometry")
            px, py = absxy(c.get("parent"))
            return (px + float(g.get("x", 0)), py + float(g.get("y", 0)),
                    float(g.get("width", 0)), float(g.get("height", 0)))

        fps = {}
        for c in r.findall("mxCell"):
            if c.get("vertex") != "1" or "container=1" in (c.get("style") or ""):
                continue
            fp = footprint(c)
            if not fp:
                continue
            px, py = absxy(c.get("parent"))
            fps[c.get("id")] = (fp[0] + px, fp[1] + py, fp[2], fp[3])

        for e in r.findall("mxCell"):
            if e.get("edge") != "1":
                continue
            st = style_dict(e.get("style", ""))
            sx, sy, sw, sh = rect(e.get("source"))
            tx, ty, tw, th = rect(e.get("target"))
            start = (sx + sw * float(st.get("exitX", 0.5)), sy + sh * float(st.get("exitY", 0.5)))
            end = (tx + tw * float(st.get("entryX", 0.5)), ty + th * float(st.get("entryY", 0.5)))
            pts = [start] + [(float(p.get("x")), float(p.get("y")))
                             for p in e.findall("mxGeometry/Array/mxPoint")] + [end]
            for i in range(len(pts) - 1):
                (x1, y1), (x2, y2) = pts[i], pts[i + 1]
                if abs(x1 - x2) > 0.5 and abs(y1 - y2) > 0.5:
                    print(f"{d.get('name')}: edge {e.get('id')} has a diagonal segment")
                    bad += 1
                for cid, (fx, fy, fw, fh) in fps.items():
                    if cid in (e.get("source"), e.get("target")):
                        continue
                    if (min(x1, x2) <= fx + fw and fx <= max(x1, x2)
                            and min(y1, y2) <= fy + fh and fy <= max(y1, y2)):
                        print(f"{d.get('name')}: edge {e.get('id')} crosses {cid}")
                        bad += 1
    print("crossings:", bad or "none")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
