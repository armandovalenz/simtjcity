#!/usr/bin/env python3
"""Generate docs/diagrams/simtj-city-aws-architecture.drawio.

    python3 docs/diagrams/tools/build_architecture.py
    python3 docs/diagrams/tools/critique_drawio.py docs/diagrams/simtj-city-aws-architecture.drawio
    python3 docs/diagrams/tools/check_routing.py docs/diagrams/simtj-city-aws-architecture.drawio

The facts come from docs/diagrams/ARCHITECTURE_CONTEXT.md. Layout follows
.kiro/skills/drawio-aws-quality-critique/SKILL.md: icons sit on a COLS/ROWS grid
inside their group, groups keep >= 40 px corridors, long edges run through those
corridors with explicit waypoints, and every edge path is axis-aligned so the
routing can be verified without a renderer. The generator refuses to write a
file whose edges cross a shape footprint.
"""

from __future__ import annotations

import sys
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr

OUT = Path(__file__).resolve().parents[1] / "simtj-city-aws-architecture.drawio"

PX, PY, HEAD, PAD = 180, 150, 40, 20  # icon pitch, group header, padding
FONT = 11
LABEL_MAX = 24

# AWS service-category colours (fill, gradient) from the critique skill.
CAT = {
    "compute": ("#D05C17", "#F78E04"),
    "storage": ("#277116", "#60A337"),
    "database": ("#3334B9", "#4D72F3"),
    "network": ("#5A30B5", "#945DF2"),
    "security": ("#C7131F", "#F54749"),
    "integration": ("#BC1356", "#F54749"),
    "management": ("#BC1356", "#F54749"),
    "ml": ("#116D5B", "#4AB29A"),
}
STROKE = {k: v[0] for k, v in CAT.items()}

SVC = {  # key -> (resIcon, category)
    "apigw": ("api_gateway", "network"),
    "lambda": ("lambda", "compute"),
    "sfn": ("step_functions", "integration"),
    "fargate": ("fargate", "compute"),
    "ecs": ("ecs", "compute"),
    "ecr": ("ecr", "compute"),
    "s3": ("s3", "storage"),
    "ddb": ("dynamodb", "database"),
    "cf": ("cloudfront", "network"),
    "cognito": ("cognito", "security"),
    "acm": ("certificate_manager_3", "security"),
    "iam": ("identity_and_access_management", "security"),
    "ses": ("simple_email_service", "integration"),
    "sns": ("sns", "integration"),
    "sqs": ("sqs", "integration"),
    "eb": ("eventbridge", "integration"),
    "cw": ("cloudwatch_2", "management"),
    "ssm": ("systems_manager", "management"),
    "budgets": ("budgets_2", "management"),
    "iot": ("iot_core", "ml"),
    "bedrock": ("bedrock", "ml"),
    "agentcore": ("bedrock_agentcore", "ml"),
    "vpc": ("vpc", "network"),
}

PERIM = (
    "points=[[0,0],[0.25,0],[0.5,0],[0.75,0],[1,0],[1,0.25],[1,0.5],[1,0.75],[1,1],"
    "[0.75,1],[0.5,1],[0.25,1],[0,1],[0,0.75],[0,0.5],[0,0.25]];"
)
GROUP_TAIL = (
    "outlineConnect=0;gradientColor=none;html=1;whiteSpace=wrap;fontSize=12;fontStyle=1;"
    "verticalAlign=top;align=left;spacingLeft=30;labelBackgroundColor=none;container=1;"
    "pointerEvents=0;collapsible=0;recursiveResize=0;"
)
CLOUD = (
    PERIM + GROUP_TAIL + "shape=mxgraph.aws4.group;grIcon=mxgraph.aws4.group_aws_cloud_alt;"
    "strokeColor=#232F3E;fillColor=none;fontColor=#232F3E;dashed=0;"
)
REGION = (
    PERIM + GROUP_TAIL + "shape=mxgraph.aws4.group;grIcon=mxgraph.aws4.group_region;"
    "strokeColor=#00A4A6;fillColor=none;fontColor=#147EBA;dashed=1;"
)
ICON_POINTS = (
    "points=[[0,0,0],[0.25,0,0],[0.5,0,0],[0.75,0,0],[1,0,0],[0,1,0],[0.25,1,0],[0.5,1,0],"
    "[0.75,1,0],[1,1,0],[0,0.25,0],[0,0.5,0],[0,0.75,0],[1,0.25,0],[1,0.5,0],[1,0.75,0]];"
)

EDGE_BASE = (
    "edgeStyle=orthogonalEdgeStyle;rounded=1;orthogonalLoop=1;jettySize=auto;html=1;"
    "jumpStyle=arc;jumpSize=16;fontSize=10;fontColor=#232F3E;labelBackgroundColor=#FFFFFF;"
)
EDGE_KIND = {
    "primary": "endArrow=open;endFill=0;strokeColor=#545B64;strokeWidth=2;",
    "secondary": "endArrow=open;endFill=0;strokeColor=#545B64;strokeWidth=1;",
    "async": "endArrow=open;endFill=0;strokeColor=#E7157B;strokeWidth=2;dashed=1;dashPattern=2 4;",
    "return": "endArrow=open;endFill=0;strokeColor=#545B64;strokeWidth=1;dashed=1;dashPattern=8 4;",
    "error": "endArrow=open;endFill=0;strokeColor=#DD344C;strokeWidth=1;dashed=1;dashPattern=8 4;",
}


class Node:
    def __init__(self, nid, parent, x, y, w, h, value, style, kind, layer="1"):
        self.id, self.parent, self.x, self.y, self.w, self.h = nid, parent, x, y, w, h
        self.value, self.style, self.kind, self.layer = value, style, kind, layer

    def abs_xy(self):
        ax, ay, p = self.x, self.y, self.parent
        while p is not None:
            ax, ay, p = ax + p.x, ay + p.y, p.parent
        return ax, ay

    def rect(self):
        ax, ay = self.abs_xy()
        return ax, ay, self.w, self.h

    def footprint(self):
        """Tile plus the label block below it (same model as critique_drawio.py)."""
        ax, ay = self.abs_xy()
        if "verticalLabelPosition=bottom" not in self.style or not self.value:
            return ax, ay, self.w, self.h
        lines = [ln for ln in self.value.replace("<br>", "\n").split("\n") if ln.strip()]
        lh = len(lines) * FONT * 1.4 + 4
        lw = max(len(ln) for ln in lines) * FONT * 0.55
        cx = ax + self.w / 2
        left, right = min(ax, cx - lw / 2), max(ax + self.w, cx + lw / 2)
        return left, ay, right - left, self.h + lh


class Page:
    def __init__(self, name, width, height):
        self.name, self.width, self.height = name, width, height
        self.nodes: dict[str, Node] = {}
        self.order: list[Node] = []
        self.edges: list[tuple] = []

    # -- vertices ---------------------------------------------------------
    def _add(self, node):
        if node.id in self.nodes:
            raise ValueError(f"{self.name}: duplicate id {node.id}")
        for v in (node.x, node.y):
            if v % 10:
                raise ValueError(f"{self.name}: {node.id} off grid ({node.x},{node.y})")
        self.nodes[node.id] = node
        self.order.append(node)
        return node

    def cloud(self, nid, x, y, w, h):
        return self._add(Node(nid, None, x, y, w, h, "<b>AWS Cloud</b>", CLOUD, "group"))

    def region(self, nid, parent, w, h):
        label = "<b>Region (from CDK context)</b>"
        return self._add(Node(nid, self.nodes[parent], 20, 40, w, h, label, REGION, "group"))

    def stack(self, nid, parent, x, y, cols, rows, label, cat):
        w, h = PAD * 2 + cols * PX, rows * PY + 10
        c = STROKE[cat]
        style = (
            "rounded=0;whiteSpace=wrap;html=1;fillColor=none;container=1;collapsible=0;"
            "pointerEvents=0;recursiveResize=0;verticalAlign=top;align=left;spacingLeft=10;"
            f"fontStyle=1;fontSize=12;strokeColor={c};fontColor={c};strokeWidth=1;"
        )
        return self._add(
            Node(nid, self.nodes[parent], x, y, w, h, f"<b>{escape(label)}</b>", style, "group")
        )

    def icon(self, nid, group, col, row, svc, line1, line2=""):
        for ln in (line1, line2):
            if len(ln) > LABEL_MAX:
                raise ValueError(f"{self.name}: {nid} label line too long: {ln!r}")
        res, cat = SVC[svc]
        fill, grad = CAT[cat]
        style = (
            ICON_POINTS + "sketch=0;outlineConnect=0;fontColor=#232F3E;"
            f"gradientColor={grad};gradientDirection=north;fillColor={fill};strokeColor=#ffffff;"
            "dashed=0;verticalLabelPosition=bottom;verticalAlign=top;align=center;html=1;"
            f"fontSize={FONT};fontStyle=0;aspect=fixed;shape=mxgraph.aws4.resourceIcon;"
            f"resIcon=mxgraph.aws4.{res};"
        )
        value = escape(line1) + (f"<br>{escape(line2)}" if line2 else "")
        g = self.nodes[group]
        x, y = PAD + col * PX + 60, HEAD + row * PY
        return self._add(Node(nid, g, x, y, 60, 60, value, style, "icon"))

    def users(self, nid, x, y, label):
        style = (
            "sketch=0;outlineConnect=0;fontColor=#232F3E;fillColor=#232F3E;strokeColor=none;"
            "dashed=0;verticalLabelPosition=bottom;verticalAlign=top;align=center;html=1;"
            f"fontSize={FONT};fontStyle=0;aspect=fixed;shape=mxgraph.aws4.users;"
        )
        return self._add(Node(nid, None, x, y, 60, 60, escape(label), style, "shape"))

    def box(self, nid, x, y, w, h, html, fill="#F2F3F3", font="#232F3E", parent=None,
            layer="1", stroke="#545B64", size=11, align="center", rounded=1):
        style = (
            f"rounded={rounded};whiteSpace=wrap;html=1;fillColor={fill};strokeColor={stroke};"
            f"fontColor={font};fontSize={size};align={align};verticalAlign=middle;spacing=8;"
        )
        p = self.nodes[parent] if parent else None
        return self._add(Node(nid, p, x, y, w, h, html, style, "rect", layer))

    def note(self, nid, x, y, w, h, html, size=11):
        style = (
            "rounded=0;whiteSpace=wrap;html=1;fillColor=#F7FAFD;strokeColor=#AAB7B8;"
            f"fontColor=#232F3E;fontSize={size};align=left;verticalAlign=top;spacing=10;"
        )
        return self._add(Node(nid, None, x, y, w, h, html, style, "rect", "2"))

    def title(self, text, sub):
        html = (
            f"<b><font style='font-size:18px'>{escape(text)}</font></b><br>"
            f"<font style='font-size:11px'>{escape(sub)}</font>"
        )
        style = (
            "text;html=1;strokeColor=none;fillColor=none;align=left;verticalAlign=top;"
            "whiteSpace=wrap;fontColor=#232F3E;fontSize=12;"
        )
        return self._add(Node("title", None, 40, 20, 1400, 50, html, style, "rect", "2"))

    # -- edges ------------------------------------------------------------
    def edge(self, eid, src, tgt, s_side, t_side, s_at=None, t_at=None, via=(), label="",
             kind="primary", marker=None):
        self.edges.append((eid, src, tgt, s_side, t_side, s_at, t_at, list(via), label, kind,
                           marker))

    @staticmethod
    def _port(node, side, at):
        x, y, w, h = node.rect()
        if side in ("l", "r"):
            py = y + h / 2 if at is None else at
            f = (py - y) / h
            return (x if side == "l" else x + w, py), (0 if side == "l" else 1, f)
        px = x + w / 2 if at is None else at
        f = (px - x) / w
        return (px, y if side == "t" else y + h), (f, 0 if side == "t" else 1)

    def resolve(self):
        out = []
        for eid, s, t, ss, ts, sa, ta, via, label, kind, marker in self.edges:
            sn, tn = self.nodes[s], self.nodes[t]
            sp, sf = self._port(sn, ss, sa)
            tp, tf = self._port(tn, ts, ta)
            pts = [sp, *via, tp]
            for a, b in zip(pts, pts[1:]):
                if a[0] != b[0] and a[1] != b[1]:
                    raise ValueError(f"{self.name}: edge {eid} segment {a}->{b} not axis-aligned")
            out.append((eid, s, t, sf, tf, via, label, kind, marker, pts))
        return out

    def crossings(self, resolved):
        shapes = [n for n in self.order if n.kind != "group"]
        bad = []
        for eid, s, t, *_rest, pts in resolved:
            for a, b in zip(pts, pts[1:]):
                for n in shapes:
                    if n.id in (s, t):
                        continue
                    fx, fy, fw, fh = n.footprint()
                    if (min(a[0], b[0]) <= fx + fw and fx <= max(a[0], b[0])
                            and min(a[1], b[1]) <= fy + fh and fy <= max(a[1], b[1])):
                        bad.append(f"{self.name}: edge {eid} crosses {n.id}")
        return bad

    # -- markers ----------------------------------------------------------
    def add_markers(self, resolved):
        style = (
            "ellipse;whiteSpace=wrap;html=1;aspect=fixed;fillColor=#232F3E;strokeColor=none;"
            "fontColor=#FFFFFF;fontSize=10;fontStyle=1;"
        )
        for eid, _s, _t, *_r, marker, pts in resolved:
            if marker is None:
                continue
            if isinstance(marker, tuple):
                n, (mx, my) = marker
                self._add(Node(f"m-{eid}", None, mx, my, 20, 20, str(n), style, "rect", "2"))
                continue
            a, b = pts[0], pts[1]
            if a[1] == b[1]:  # horizontal first segment: badge above it
                x = (min(a[0], b[0]) + max(a[0], b[0])) / 2
                mx, my = round(x / 10) * 10 - 10, (int(a[1]) // 10) * 10 - 30
            else:  # vertical first segment: badge to its right, near the source end
                mx = (int(a[0]) // 10) * 10 + 10
                my = (int(a[1]) // 10) * 10 + (10 if b[1] > a[1] else -30)
            self._add(Node(f"m-{eid}", None, mx, my, 20, 20, str(marker), style, "rect", "2"))

    # -- xml --------------------------------------------------------------
    def xml(self, pid):
        resolved = self.resolve()
        self.add_markers(resolved)
        bad = self.crossings(resolved)
        if bad:
            raise SystemExit("routing failed:\n  " + "\n  ".join(bad))
        rows = [
            '<mxCell id="0" />',
            '<mxCell id="1" value="Content" parent="0" />',
            '<mxCell id="2" value="Annotations" parent="0" />',
        ]
        for n in self.order:
            parent = n.parent.id if n.parent else n.layer
            rows.append(
                f'<mxCell id="{n.id}" value={quoteattr(n.value)} style={quoteattr(n.style)} '
                f'vertex="1" parent="{parent}"><mxGeometry x="{n.x:g}" y="{n.y:g}" '
                f'width="{n.w:g}" height="{n.h:g}" as="geometry" /></mxCell>'
            )
        for eid, s, t, sf, tf, via, label, kind, _m, _pts in resolved:
            style = (
                EDGE_BASE + EDGE_KIND[kind]
                + f"exitX={sf[0]:.4g};exitY={sf[1]:.4g};exitDx=0;exitDy=0;"
                + f"entryX={tf[0]:.4g};entryY={tf[1]:.4g};entryDx=0;entryDy=0;"
            )
            pts = "".join(f'<mxPoint x="{x:g}" y="{y:g}" />' for x, y in via)
            arr = f'<Array as="points">{pts}</Array>' if via else ""
            rows.append(
                f'<mxCell id="{eid}" value={quoteattr(escape(label))} style={quoteattr(style)} '
                f'edge="1" parent="1" source="{s}" target="{t}">'
                f'<mxGeometry relative="1" as="geometry">{arr}</mxGeometry></mxCell>'
            )
        body = "\n        ".join(rows)
        return (
            f'  <diagram id="{pid}" name={quoteattr(self.name)}>\n'
            f'    <mxGraphModel dx="1400" dy="900" grid="1" gridSize="10" guides="1" '
            f'tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" '
            f'pageWidth="{self.width}" pageHeight="{self.height}" math="0" shadow="0" '
            f'background="none">\n      <root>\n        {body}\n      </root>\n'
            f"    </mxGraphModel>\n  </diagram>"
        )


SUB = "Source: docs/diagrams/ARCHITECTURE_CONTEXT.md, main 31ad2b6, 2026-12-01"


def legend_html(title, flows, notes=()):
    items = "".join(f"<b>{i}</b>&nbsp;{escape(t)}<br>" for i, t in flows)
    extra = "".join(f"&bull; {escape(n)}<br>" for n in notes)
    keys = (
        "<b>Lines:</b> grey solid = request &nbsp;&bull;&nbsp; pink dotted = async / event "
        "&nbsp;&bull;&nbsp; grey dashed = return &nbsp;&bull;&nbsp; red dashed = error path. "
        "An edge ending on a stack box is a stack-to-stack flow; its detail is on another page."
    )
    return f"<b>{escape(title)}</b><br>{items}{extra}{keys}"


# ---------------------------------------------------------------------------
# Page 1: system overview
# ---------------------------------------------------------------------------
def page_overview():
    p = Page("1. System overview", 2660, 1720)
    p.title("SimTJ City — AWS architecture (MVP)", SUB)
    p.users("user", 50, 320, "User")
    p.box("browser", 160, 310, 180, 80, "<b>Browser SPA</b><br>React, MapLibre, Three.js")
    p.box("maptiler", 160, 560, 180, 70, "<b>MapTiler</b><br>style, tiles, terrain (licensed)",
          fill="#FFF7E6", font="#7A5B10")
    p.box("github", 2440, 1200, 180, 80, "<b>GitHub Actions</b><br>OIDC, deploy.yml")

    p.cloud("cloud", 420, 200, 1940, 1170)
    p.region("region", "cloud", 1900, 1110)
    # row A
    p.stack("web", "region", 20, 40, 2, 1, "Web_Stack", "network")
    p.icon("cf", "web", 0, 0, "cf", "Amazon CloudFront", "SPA, config.json, CSP")
    p.icon("s3web", "web", 1, 0, "s3", "Amazon S3", "web bucket, OAC only")
    p.stack("auth", "region", 480, 40, 3, 1, "Auth_Stack (D-03)", "security")
    p.icon("cognito", "auth", 0, 0, "cognito", "Amazon Cognito", "email one-time code")
    p.icon("ses", "auth", 1, 0, "ses", "Amazon SES", "sign-in email")
    p.icon("pretoken", "auth", 2, 0, "lambda", "Lambda pre-token", "role claim")
    p.stack("api", "region", 1120, 40, 3, 2, "Api_Stack", "network")
    p.icon("apigw", "api", 0, 0, "apigw", "API Gateway HTTP API", "Cognito JWT authorizer")
    p.icon("req", "api", 1, 0, "lambda", "Lambda request handlers", "projects to versions")
    p.icon("helper", "api", 2, 0, "lambda", "Lambda helper (Spín)", "chat, memory, proposals")
    p.icon("ai", "api", 0, 1, "lambda", "Lambda AI api + worker", "planning, evaluation")
    p.icon("approval", "api", 1, 1, "lambda", "Lambda approval", "approve, reject")
    p.icon("comparison", "api", 2, 1, "lambda", "Lambda comparison", "only delta producer")
    # row B
    p.stack("sim", "region", 20, 410, 3, 2, "Simulation_Stack (ADR-005)", "compute")
    p.icon("runapi", "sim", 0, 0, "lambda", "Lambda run lifecycle", "create, read, cancel")
    p.icon("sfnrun", "sim", 1, 0, "sfn", "Step Functions Run", "Standard")
    p.icon("sumo", "sim", 2, 0, "fargate", "ECS Fargate SUMO", "ARM64 task")
    p.icon("sfnprep", "sim", 0, 1, "sfn", "Step Functions prep", "network prep, demand")
    p.icon("eb", "sim", 1, 1, "eb", "Amazon EventBridge", "execution status")
    p.icon("reconciler", "sim", 2, 1, "lambda", "Lambda run-reconciler", "backstop")
    p.stack("agents", "region", 660, 410, 4, 1, "Agents_Stack (ADR-007, ADR-015)", "ml")
    p.icon("memory", "agents", 0, 0, "agentcore", "AgentCore Memory", "Spín, 30-day events")
    p.icon("planning", "agents", 1, 0, "agentcore", "AgentCore planning", "Strands, serves Spín")
    p.icon("bedrock", "agents", 2, 0, "bedrock", "Amazon Bedrock", "models + guardrail")
    p.icon("evaluation", "agents", 3, 0, "agentcore", "AgentCore evaluation", "Strands runtime")
    p.stack("rt", "region", 1480, 410, 2, 1, "Realtime_Stack (ADR-006)", "ml")
    p.icon("iot", "rt", 0, 0, "iot", "AWS IoT Core", "MQTT over WSS")
    p.icon("iotauth", "rt", 1, 0, "lambda", "Lambda iot-authorizer", "topic authorization")
    # row C
    p.stack("data", "region", 20, 780, 3, 1, "Storage + Metadata (ADR-003)", "storage")
    p.icon("s3", "data", 0, 0, "s3", "Amazon S3", "Artifact_Bucket")
    p.icon("projects", "data", 1, 0, "ddb", "DynamoDB Projects", "metadata, pointers")
    p.icon("simulations", "data", 2, 0, "ddb", "DynamoDB Simulations", "run state")
    p.stack("ops", "region", 660, 780, 4, 1, "Cost + Observability", "management")
    p.icon("budgets", "ops", 0, 0, "budgets", "AWS Budgets", "monthly, tag-scoped")
    p.icon("ssm", "ops", 1, 0, "ssm", "Parameter Store", "limits, flags, API URL")
    p.icon("cw", "ops", 2, 0, "cw", "Amazon CloudWatch", "logs, alarms")
    p.icon("sns", "ops", 3, 0, "sns", "Amazon SNS", "alarm email")
    p.stack("found", "region", 1480, 780, 2, 2, "Network, Images, Certs, CI", "network")
    p.icon("vpc", "found", 0, 0, "vpc", "Amazon VPC", "2 AZ, no NAT")
    p.icon("acm", "found", 1, 0, "acm", "AWS Certificate Manager", "web + auth, us-east-1")
    p.icon("ecr", "found", 0, 1, "ecr", "Amazon ECR", "SUMO + agent images")
    p.icon("iam", "found", 1, 1, "iam", "IAM OIDC roles", "GitHub plan + deploy")

    api_x, api_y, api_w, api_h = p.nodes["api"].rect()
    sim_x, sim_y, sim_w, sim_h = p.nodes["sim"].rect()
    ag_x = p.nodes["agents"].rect()[0]
    rt_x, rt_y, rt_w, _ = p.nodes["rt"].rect()
    data_y = p.nodes["data"].rect()[1]
    gap_ab = api_y + api_h + 10  # first lane of the row A / row B corridor
    gap_bc = sim_y + sim_h + 30  # row B / row C corridor
    col_sa = (sim_x + sim_w + ag_x) / 2  # Simulation / Agents corridor
    cogx = p.nodes["cognito"].rect()[0] + 30
    apix = p.nodes["apigw"].rect()[0] + 30
    iotx = p.nodes["iot"].rect()[0] + 30

    p.edge("e-user", "user", "browser", "r", "l")
    p.edge("e-cf", "browser", "cf", "r", "l", label="HTTPS", marker=1)
    p.edge("e-tiles", "browser", "maptiler", "b", "t", label="tiles, terrain", marker=2)
    p.edge("e-auth", "browser", "cognito", "t", "t", s_at=260,
           via=[(260, 140), (cogx, 140)], label="sign in", marker=3)
    p.edge("e-api", "browser", "apigw", "t", "t", s_at=200,
           via=[(200, 120), (apix, 120)], label="REST + JWT", marker=4)
    p.edge("e-cfs3", "cf", "s3web", "r", "l", kind="secondary")
    p.edge("e-ses", "cognito", "ses", "r", "l", kind="secondary")
    p.edge("e-req", "apigw", "req", "r", "l", kind="secondary")
    p.edge("e-agents", "api", "agents", "b", "t", s_at=api_x + 40, t_at=api_x + 40,
           marker=(7, (api_x + 50, api_y + api_h - 20)))
    p.edge("e-run", "api", "sim", "b", "t", s_at=api_x + 140, t_at=sim_x + 290,
           via=[(api_x + 140, gap_ab + 20), (sim_x + 290, gap_ab + 20)],
           marker=(5, (api_x + 150, api_y + api_h - 20)))
    p.edge("e-data", "api", "data", "b", "r", s_at=api_x + 220, t_at=data_y + 80,
           via=[(api_x + 220, gap_ab), (col_sa, gap_ab), (col_sa, data_y + 80)],
           marker=(8, (api_x + 230, api_y + api_h - 20)))
    p.edge("e-live", "iot", "browser", "t", "r", t_at=370,
           via=[(iotx, gap_ab + 40), (380, gap_ab + 40), (380, 370)],
           kind="async", marker=(6, (iotx - 60, gap_ab + 10)))
    p.edge("e-simdata", "sim", "data", "b", "t", s_at=sim_x + 140, t_at=sim_x + 140,
           label="results")
    p.edge("e-telemetry", "sim", "rt", "b", "b", s_at=sim_x + 520, t_at=rt_x + rt_w - 60,
           via=[(sim_x + 520, gap_bc), (rt_x + rt_w - 60, gap_bc)],
           label="status + telemetry", kind="async")
    p.edge("e-sfn1", "runapi", "sfnrun", "r", "l", kind="secondary")
    p.edge("e-sfn2", "sfnrun", "sumo", "r", "l", label="runTask.sync", kind="secondary")
    p.edge("e-eb", "eb", "reconciler", "r", "l", kind="async")
    p.edge("e-mem", "planning", "memory", "l", "r", kind="secondary")
    p.edge("e-bp", "planning", "bedrock", "r", "l", kind="secondary")
    p.edge("e-be", "evaluation", "bedrock", "l", "r", kind="secondary")
    p.edge("e-iotauth", "iotauth", "iot", "l", "r", kind="secondary")
    p.edge("e-alarm", "cw", "sns", "r", "l", label="alarms", kind="secondary")
    p.edge("e-ci", "github", "iam", "l", "r", label="OIDC")

    p.note("legend", 40, 1400, 2580, 290, legend_html(
        "Numbered flows",
        [(1, "Load the app: CloudFront serves the SPA and config.json from the web bucket."),
         (2, "Map tiles: the browser fetches the MapTiler style, vector tiles and terrain directly."),
         (3, "Sign in: Cognito email one-time code, sent through SES (dev also allows the ADR-016 demo password)."),
         (4, "API: every call carries a Cognito JWT; Lambdas read and write DynamoDB and S3."),
         (5, "Run: run-create starts the Run state machine; validator, SUMO on Fargate, finalizer."),
         (6, "Live: the SUMO task publishes status and sampled telemetry to IoT Core; the browser subscribes over WSS."),
         (7, "Spín and AI: the helper and AI Lambdas invoke the AgentCore runtimes, whose read-only tools call the API."),
         (8, "Writes: S3 object first, then the DynamoDB pointer with a conditional write.")],
        ["Agents_Stack holds no data store: the runtimes reach data only through the API.",
         "The Bedrock Guardrail is applied by the planning runtime to the Spín model (no aws4 stencil, so it is named in the label).",
         "MapTiler is external and licensed; tiles are never cached in S3 or git (ADR-010)."],
    ), size=12)
    return p


# ---------------------------------------------------------------------------
# Page 2: simulation run lifecycle
# ---------------------------------------------------------------------------
def page_run():
    p = Page("2. Simulation run lifecycle", 1960, 1240)
    p.title("Simulation run lifecycle", SUB)
    p.box("browser", 40, 310, 180, 80, "<b>Browser</b><br>editor Simulate button")
    p.cloud("cloud", 280, 200, 1640, 720)
    p.region("region", "cloud", 1600, 660)
    p.stack("api", "region", 20, 40, 1, 1, "Api_Stack", "network")
    p.icon("apigw", "api", 0, 0, "apigw", "API Gateway", "POST /runs")
    p.stack("sim", "region", 300, 40, 4, 3, "Simulation_Stack", "compute")
    p.icon("create", "sim", 0, 0, "lambda", "Lambda run-create", "admission, start")
    p.icon("validator", "sim", 1, 0, "lambda", "Lambda run-validator", "patch set check")
    p.icon("sumo", "sim", 2, 0, "fargate", "ECS Fargate SUMO", "ecs:runTask.sync")
    p.icon("finalizer", "sim", 3, 0, "lambda", "Lambda run-finalizer", "verify, then SUCCEEDED")
    p.icon("sfn", "sim", 0, 1, "sfn", "Step Functions Run", "Standard, runs row 1")
    p.icon("failure", "sim", 1, 1, "lambda", "Lambda failure-handler", "FAILED")
    p.icon("eb", "sim", 2, 1, "eb", "Amazon EventBridge", "execution status")
    p.icon("reconciler", "sim", 3, 1, "lambda", "Lambda run-reconciler", "backstop")
    p.icon("read", "sim", 0, 2, "lambda", "Lambda run-read", "status, results")
    p.icon("cancel", "sim", 1, 2, "lambda", "Lambda run-cancel", "CANCELLED")
    p.icon("ecr", "sim", 2, 2, "ecr", "Amazon ECR", "sumo-runner image")
    p.stack("data", "region", 1160, 40, 2, 1, "Storage + Metadata", "storage")
    p.icon("s3", "data", 0, 0, "s3", "Amazon S3", "inputs, results")
    p.icon("ddb", "data", 1, 0, "ddb", "DynamoDB Simulations", "authoritative state")
    p.stack("rt", "region", 1160, 260, 1, 1, "Realtime_Stack", "ml")
    p.icon("iot", "rt", 0, 0, "iot", "AWS IoT Core", "interim states only")

    sim_x, sim_y, sim_w, sim_h = p.nodes["sim"].rect()
    data_x, data_y, data_w, data_h = p.nodes["data"].rect()
    rt_x, rt_y, rt_w, rt_h = p.nodes["rt"].rect()
    corr = (sim_x + sim_w + data_x) / 2
    p.edge("e1", "browser", "apigw", "r", "l", label="POST /runs", marker=1)
    p.edge("e2", "apigw", "create", "r", "l", kind="secondary")
    p.edge("e3", "create", "validator", "r", "l", label="StartExecution", marker=2)
    p.edge("e4", "validator", "sumo", "r", "l", label="QUEUED", marker=3)
    p.edge("e5", "sumo", "finalizer", "r", "l", label="exit code", marker=4)
    p.edge("e6", "finalizer", "data", "r", "l", t_at=p.nodes["finalizer"].rect()[1] + 30,
           label="manifest + SUCCEEDED", marker=5)
    p.edge("e7", "sim", "rt", "r", "l", s_at=rt_y + 80, label="status (MQTT)", kind="async",
           marker=6)
    p.edge("e8", "eb", "reconciler", "r", "l", kind="async")
    p.edge("e9", "reconciler", "data", "r", "b", t_at=data_x + 300,
           via=[(corr, p.nodes["reconciler"].rect()[1] + 30), (corr, data_y + data_h + 30),
                (data_x + 300, data_y + data_h + 30)],
           label="repair state", kind="return")
    p.edge("e10", "sfn", "failure", "r", "l", kind="error", label="Catch")

    states = [
        ("CREATED", "run-create", "n"), ("VALIDATING", "run-validator", "n"),
        ("QUEUED", "run-validator", "n"), ("PREPARING", "SUMO task", "n"),
        ("RUNNING", "SUMO task", "n"), ("FINALIZING", "run-finalizer", "n"),
        ("SUCCEEDED", "run-finalizer only", "s"), ("FAILED", "validator, finalizer, handler", "f"),
        ("CANCELLED", "run-cancel, reconciler", "f"),
    ]
    chip = {"n": ("#E6F6F7", "#147EBA"), "s": ("#E9F3D2", "#3F6212"), "f": ("#FDE8E8", "#B3222E")}
    for i, (st, who, k) in enumerate(states):
        fill, font = chip[k]
        p.box(f"st-{i}", 40 + i * 210, 960, 190, 60, f"<b>{st}</b><br>{escape(who)}",
              fill=fill, font=font, layer="2", stroke=font, size=10)
    p.note("legend", 40, 1050, 1880, 170, legend_html(
        "Run lifecycle (fixed by ARCHITECTURE_V2)",
        [(1, "The editor creates a run for a saved scenario version (idempotency key)."),
         (2, "run-create writes CREATED and starts the Run execution."),
         (3, "run-validator re-checks the patch set; a failure ends the run as FAILED before any task."),
         (4, "The SUMO task applies the patch set, simulates and uploads inputs and results to S3."),
         (5, "Exit code zero is not success: run-finalizer verifies the result manifest and checksums, then writes SUCCEEDED."),
         (6, "Interim states and sampled telemetry go to IoT Core; DynamoDB Simulations stays authoritative.")],
        ["A Catch on every state sends errors to run-failure-handler (FAILED). EventBridge execution events drive run-reconciler."],
    ))
    return p


# ---------------------------------------------------------------------------
# Page 3: AI
# ---------------------------------------------------------------------------
def page_ai():
    p = Page("3. AI: Spín, product agents, approval", 2240, 1180)
    p.title("AI: Spín, planning and evaluation product agents, approval and comparison", SUB)
    p.box("browser", 40, 310, 180, 80, "<b>Browser</b><br>Spín panel, editor")
    p.cloud("cloud", 280, 200, 1920, 620)
    p.region("region", "cloud", 1880, 560)
    p.stack("http", "region", 160, 40, 1, 1, "Api_Stack HTTP API", "network")
    p.icon("apigw", "http", 0, 0, "apigw", "API Gateway", "Cognito JWT")
    p.stack("fn", "region", 440, 40, 3, 3, "Api_Stack AI functions", "compute")
    p.icon("helper", "fn", 0, 0, "lambda", "Lambda helper (Spín)", "validate + persist draft")
    p.icon("approval", "fn", 1, 0, "lambda", "Lambda approval", "approve, reject")
    p.icon("comparison", "fn", 2, 0, "lambda", "Lambda comparison", "gate + metric deltas")
    p.icon("papi", "fn", 0, 1, "lambda", "Lambda planning-api", "admission")
    p.icon("pworker", "fn", 1, 1, "lambda", "Lambda planning-worker", "Output_Guard")
    p.icon("dlq", "fn", 2, 1, "sqs", "Amazon SQS", "worker DLQs")
    p.icon("eapi", "fn", 0, 2, "lambda", "Lambda evaluation-api", "admission, reuse")
    p.icon("eworker", "fn", 1, 2, "lambda", "Lambda evaluation-worker", "cites computed numbers")
    p.stack("agents", "region", 1080, 40, 4, 1, "Agents_Stack", "ml")
    p.icon("memory", "agents", 0, 0, "agentcore", "AgentCore Memory", "summary, semantic, pref.")
    p.icon("planning", "agents", 1, 0, "agentcore", "AgentCore planning", "read-only tools")
    p.icon("bedrock", "agents", 2, 0, "bedrock", "Amazon Bedrock", "models + guardrail")
    p.icon("evaluation", "agents", 3, 0, "agentcore", "AgentCore evaluation", "narrative only")
    p.stack("data", "region", 1080, 280, 3, 1, "Storage + Metadata", "storage")
    p.icon("s3", "data", 0, 0, "s3", "Amazon S3", "ai/, comparisons/")
    p.icon("projects", "data", 1, 0, "ddb", "DynamoDB Projects", "PROPOSAL#, DECISION#")
    p.icon("ssm", "data", 2, 0, "ssm", "Parameter Store", "AI limit, API URL")

    fn_x, fn_y, fn_w, fn_h = p.nodes["fn"].rect()
    ag_x, ag_y, ag_w, ag_h = p.nodes["agents"].rect()
    d_x, d_y, d_w, d_h = p.nodes["data"].rect()
    apix = p.nodes["apigw"].rect()[0] + 30
    p.edge("e1", "browser", "apigw", "r", "l", label="chat, approve", marker=1)
    p.edge("e2", "apigw", "helper", "r", "l", kind="secondary")
    p.edge("e3", "fn", "agents", "r", "l", s_at=ag_y + 80, label="invoke", marker=2)
    p.edge("e4", "planning", "memory", "l", "r", kind="secondary")
    p.edge("e5", "planning", "bedrock", "r", "l", kind="secondary")
    p.edge("e6", "evaluation", "bedrock", "l", "r", kind="secondary")
    p.edge("e7", "agents", "apigw", "t", "t", s_at=ag_x + 400,
           via=[(ag_x + 400, 160), (apix, 160)], label="read-only tools", kind="return",
           marker=3)
    p.edge("e8", "fn", "data", "r", "l", s_at=d_y + 80,
           label="persist", marker=4)
    p.edge("e9", "papi", "pworker", "r", "l", label="async", kind="async")
    p.edge("e10", "pworker", "dlq", "r", "l", kind="error", label="on failure")
    p.edge("e11", "eapi", "eworker", "r", "l", label="async", kind="async", marker=5)
    p.note("legend", 40, 860, 2160, 290, legend_html(
        "AI flows (ADR-007, ADR-015)",
        [(1, "Spín chat and Accept/Reject go through the JWT-protected API."),
         (2, "The helper and the AI workers invoke the AgentCore runtimes; Spín runs on the planning runtime with Memory."),
         (3, "Runtime tools are read-only and call the API; the product agents never write to S3 or DynamoDB."),
         (4, "The helper validates a Spín draft, writes the S3 artifact, then one transaction: PROPOSAL# pointer + AIRATE# daily counter. "
             "approve writes a new scenario version (AI_APPROVED) and a DECISION# record; reject writes only DECISION#."),
         (5, "Evaluation narrates deltas that the comparison Lambda computed; it never recomputes numbers.")],
        ["A proposal becomes a scenario version only after human approval and mechanical validation.",
         "Dev Spín model: Claude Haiku 4.5 inference profile behind the Bedrock Guardrail (docs/runbooks/ai-helper.md)."],
    ))
    return p


# ---------------------------------------------------------------------------
# Page 4: study area, network prep and demand
# ---------------------------------------------------------------------------
def page_prep():
    p = Page("4. Study area, network prep, demand", 2120, 1100)
    p.title("Study area preparation, synthetic demand and artifact access", SUB)
    p.box("browser", 40, 310, 180, 80, "<b>Browser</b><br>setup panel, editor")
    p.box("osm", 1880, 310, 200, 80, "<b>OpenStreetMap</b><br>source data (ODbL)")
    p.cloud("cloud", 280, 200, 1560, 660)
    p.region("region", "cloud", 1520, 600)
    p.stack("http", "region", 160, 40, 1, 1, "Api_Stack HTTP API", "network")
    p.icon("apigw", "http", 0, 0, "apigw", "API Gateway", "Cognito JWT")
    p.stack("fn", "region", 440, 40, 2, 2, "Api_Stack request Lambdas", "compute")
    p.icon("area", "fn", 0, 0, "lambda", "Lambda area", "study areas")
    p.icon("zones", "fn", 1, 0, "lambda", "Lambda zone-set", "zones for demand")
    p.icon("demand", "fn", 0, 1, "lambda", "Lambda demand-input", "default-demand too")
    p.icon("artifacts", "fn", 1, 1, "lambda", "Lambda artifact-access", "presigned reads")
    p.stack("sim", "region", 900, 40, 3, 2, "Simulation_Stack", "compute")
    p.icon("nfail", "sim", 0, 0, "lambda", "Lambda prep-failure", "FAILED area")
    p.icon("nprep", "sim", 1, 0, "sfn", "Step Functions", "NetworkPrep")
    p.icon("ntask", "sim", 2, 0, "fargate", "ECS Fargate", "network-prep task")
    p.icon("dfail", "sim", 0, 1, "lambda", "Lambda build-failure", "FAILED demand")
    p.icon("dbuild", "sim", 1, 1, "sfn", "Step Functions", "DemandBuild")
    p.icon("dtask", "sim", 2, 1, "fargate", "ECS Fargate", "demand-build task")
    p.stack("data", "region", 440, 410, 3, 1, "Storage + Metadata", "storage")
    p.icon("s3", "data", 0, 0, "s3", "Amazon S3", "revisions, zones, demand")
    p.icon("catalog", "data", 1, 0, "s3", "Amazon S3", "transit/catalogs/")
    p.icon("projects", "data", 2, 0, "ddb", "DynamoDB Projects", "AREA#, DEMAND#")

    fn_x, fn_y, fn_w, fn_h = p.nodes["fn"].rect()
    sim_x, sim_y, sim_w, sim_h = p.nodes["sim"].rect()
    d_x, d_y, d_w, d_h = p.nodes["data"].rect()
    p.edge("e1", "browser", "apigw", "r", "l", label="set up area", marker=1)
    p.edge("e2", "apigw", "area", "r", "l", kind="secondary")
    p.edge("e3", "fn", "sim", "r", "l", s_at=sim_y + 80, t_at=sim_y + 80, label="start",
           marker=2)
    p.edge("e4", "nprep", "ntask", "r", "l", label="runTask.sync", kind="secondary")
    p.edge("e5", "nprep", "nfail", "l", "r", kind="error")
    p.edge("e6", "dbuild", "dtask", "r", "l", label="runTask.sync", kind="secondary", marker=3)
    p.edge("e7", "dbuild", "dfail", "l", "r", kind="error")
    p.edge("e8", "osm", "ntask", "l", "r", label="OSM extract")
    p.edge("e9", "sim", "data", "b", "r", s_at=sim_x + 290, t_at=d_y + 80,
           via=[(sim_x + 290, d_y + 80)], label="artifacts, then pointers", marker=4)
    p.edge("e10", "fn", "data", "b", "t", s_at=fn_x + 200, t_at=fn_x + 200,
           kind="return", marker=5)
    p.note("legend", 40, 900, 2040, 180, legend_html(
        "Study area and demand flows",
        [(1, "The user drags a study area inside the Zona Río rectangle (D-01, capped at 4 km²)."),
         (2, "area / demand-input / default-demand start the NetworkPrep or DemandBuild state machines; errors go to the failure Lambdas."),
         (3, "network-prep converts OSM to a SUMO network revision and reads the transit catalog; demand-build writes a synthetic demand revision."),
         (4, "Artifacts go to S3 first, then the DynamoDB pointer (AREA#, DEMAND#)."),
         (5, "artifact-access returns presigned S3 reads for the editor, replay and transit overlay.")],
        ["Demand is synthetic and labelled synthetic. The network revision stays immutable; edits live in patch sets."],
    ))
    return p


# ---------------------------------------------------------------------------
# Page 5: CDK stacks and deploy order
# ---------------------------------------------------------------------------
def page_cdk():
    p = Page("5. CDK stacks and deploy order", 1800, 1060)
    p.title("AWS CDK v2 stacks (bin/app.ts) and deploy", SUB)
    cols = [  # (x, [(id, title, detail)])
        (40, [("images", "Images", "ECR: sumo-runner, planning, evaluation"),
              ("network", "Network", "VPC 2 AZ, no NAT, S3 endpoint"),
              ("storage", "Storage", "Artifact_Bucket"),
              ("metadata", "Metadata", "Projects, Simulations"),
              ("cost", "Cost", "budget, limits, flags"),
              ("webcert", "WebCert", "ACM web + auth, us-east-1")]),
        (440, [("auth", "Auth", "pool, groups, SES, pre-token"),
               ("agents", "Agents", "2 runtimes, Memory, guardrail"),
               ("realtime", "Realtime", "IoT authorizer, logging")]),
        (840, [("simulation", "Simulation", "cluster, 3 tasks, 3 machines"),
               ("api", "Api", "HTTP API, Lambdas, workers")]),
        (1240, [("web", "Web", "bucket, CloudFront, config.json"),
                ("observability", "Observability", "alarms, alarm topic")]),
    ]
    for x, items in cols:
        for i, (sid, title, detail) in enumerate(items):
            p.box(sid, x, 100 + i * 120, 300, 70, f"<b>{title}</b><br>{escape(detail)}",
                  fill="#FFFFFF", stroke="#232F3E")
    p.box("ci", 1240, 460, 300, 70, "<b>SimTJ-Shared-CiAccess</b><br>GitHub OIDC, plan + deploy roles",
          fill="#FFFFFF", stroke="#232F3E")
    p.box("gha", 1240, 620, 300, 70, "<b>GitHub Actions deploy.yml</b><br>plan (diff), then deploy",
          fill="#F2F3F3")

    def y(n):
        return p.nodes[n].rect()[1] + 35

    def dep(eid, src, tgt, lane):
        sx, tx = p.nodes[src].rect()[0], p.nodes[tgt].rect()[0]
        side = "l" if sx == tx else "r"
        if y(src) == y(tgt) and side == "r":
            p.edge(eid, src, tgt, "r", "l", kind="secondary")
        else:
            p.edge(eid, src, tgt, side, "l", via=[(lane, y(src)), (lane, y(tgt))],
                   kind="secondary")

    dep("d1", "webcert", "auth", 360)
    dep("d2", "images", "agents", 380)
    dep("d3", "metadata", "realtime", 400)
    dep("d4", "auth", "realtime", 420)
    dep("d5", "realtime", "simulation", 780)
    dep("d6", "agents", "api", 800)
    dep("d7", "auth", "api", 760)
    dep("d8", "simulation", "api", 820)
    dep("d9", "api", "web", 1180)
    dep("d10", "api", "observability", 1200)
    p.edge("d11", "gha", "ci", "t", "b", label="OIDC", marker=1)
    p.note("legend", 40, 820, 1720, 220, legend_html(
        "Stacks and deploy",
        [(1, "deploy.yml assumes the plan role for cdk diff, then the deploy role after environment approval; "
             "images deploy by digest from the SUMO_, PLANNING_ and EVALUATION_IMAGE_DIGEST repository variables.")],
        ["Columns follow the creation order in bin/app.ts; arrows show the main cross-stack references, not all of them.",
         "Not drawn as arrows: Simulation also reads Network, Storage, Metadata, Cost and Images; Api reads Storage and Metadata; "
         "Web reads WebCert, Auth, Realtime and Storage; Observability reads Simulation, Metadata, Auth and Realtime.",
         "Physical names: SimTJ-<Env>-<Stack>. The region comes from CDK context, never hard-coded."],
    ))
    return p


def main():
    pages = [page_overview(), page_run(), page_ai(), page_prep(), page_cdk()]
    body = "\n".join(pg.xml(f"page-{i + 1}") for i, pg in enumerate(pages))
    xml = f'<mxfile host="app.diagrams.net" agent="build_architecture.py" version="24.7.17">\n{body}\n</mxfile>\n'
    OUT.write_text(xml, encoding="utf-8")
    print(f"wrote {OUT} ({len(pages)} pages)")


if __name__ == "__main__":
    sys.exit(main())
