---
inclusion: auto
name: drawio-aws-quality-critique
description: Pre-flight quality critique for generated .drawio files that use the official AWS Architecture Icons (aws4 stencils). Run it on every diagram XML before writing the file — structure, grid alignment, label-aware collision detection, edge routing, AWS colour and stencil-name validation. Use when creating, editing or reviewing an AWS architecture diagram in draw.io format.
---

# Draw.io diagram quality critique — AWS stencil edition

Run this critique on every generated diagram XML **before** writing the file.
Fix every issue found before saving. Do not write a substandard diagram.

Mechanical checker: `docs/diagrams/tools/critique_drawio.py`.

```bash
python3 docs/diagrams/tools/critique_drawio.py docs/diagrams/<file>.drawio
```

It exits non-zero on any failure and prints one line per issue with the cell id.
The checklist below is the contract; the script enforces the parts a machine can
decide. Judgement items are marked **(eye)**.

> **A clean checker run is necessary, not sufficient.** The script proves
> structure, grid, footprints, colours, stencil names and edge *styles*. It does
> **not** prove edge *routing* — see "The checker cannot see routing" below. A
> diagram that passes can still have an arrow cutting through an icon. Always do
> the routing pass before you call a diagram done.

## Lessons from use

Learnings from building the SimTJ City diagram (602 issues → 0). Read these
before you start; they are the mistakes most likely to recur.

1. **Generate from a layout script, not by hand-writing XML.** Author a small
   Python emitter that places icons on a `COLS`/`ROWS` grid and a `CAT` colour
   map, then writes the `.drawio`. Hand-placed coordinates drift off the grid and
   collide; a generator makes pitch and alignment structural. Keep the generator
   next to the checker (`docs/diagrams/tools/`) and regenerate, re-critique, then
   copy into place.
2. **The checker cannot see routing — verify waypoints separately.** draw.io's
   orthogonal router does not avoid obstacles, and the critique script only reads
   edge *style*, never geometry. After the critique passes, run a second pass
   that walks every explicit `<mxPoint>` segment against every absolute shape
   footprint and asserts zero crossings. The helper used for this is in
   "Routing verification" below. Short auto-routed edges between adjacent
   neighbours are the residual risk: there is nothing to cross between
   neighbours, but confirm it in a renderer when one is available.
3. **Drop a crossing edge to group level instead of threading it.** When a
   per-Lambda arrow has to cross two or three icon rows to reach another stack,
   do not snake it through — draw one edge stack-to-stack (`gapi → gdata`) and
   keep the per-component wiring on a drill-down page. This removed roughly half
   the page-1 edges and every through-icon crossing at once. State in the legend
   that a stack-to-stack edge is a flow whose detail lives on another page.
4. **Reserve routing corridors in the layout up front.** Leave a ≥ 40px gap
   between adjacent groups and a band above the first group row and below the
   last. Route long-haul edges (browser → data column, cross-stack) through those
   corridors with explicit waypoints. If you lay groups out edge-to-edge there is
   nowhere for a long edge to go but through an icon.
5. **Move detail out of the label, not into a bigger tile.** The label cap
   (2 lines × 26 chars) is tight on purpose. When a service needs more
   explanation, put it in a note panel or the legend. Resist widening the label
   or resizing the icon — both are caught, and resizing distorts the official
   stencil.
6. **Scope the label cap to `resourceIcon` only.** A group-container *header* is
   laid out inside its own box and is not an outside-the-tile label, so the
   2-line / 26-char rule must not apply to it. (The first checker version wrongly
   flagged group titles; the rule now keys on `shape=…resourceIcon`.)
7. **Verify stencil names against the real source, and keep a known set.** Four
   plausible names were wrong on the first pass: ECR is `ecr` (not
   `elastic_container_registry`), Budgets is `budgets_2`, ACM is
   `certificate_manager_3`, AgentCore is `bedrock_agentcore` (distinct from
   `bedrock`). An unknown name renders as a blank rectangle and the diagram
   silently loses an icon. The checker carries a `KNOWN_STENCILS` set; when you
   introduce a service not in it, confirm the name in draw.io's
   `Sidebar-AWS4.js` / `Sidebar-AWS4b.js` and add it there in the same change.
8. **Self-test the checker when you change it.** Introduce one deliberate
   regression (flip a `strokeColor` to `none`, drop a `rounded=1`) and confirm
   the checker fails on it. A critique that cannot fail is worse than none.
9. **Prove nothing was lost after a re-layout.** Re-spacing is easy to do by
   dropping a node. Diff the set of `resIcon` names before and after; the count
   and the set must match.

## Why this is not the generic checklist

The generic critique assumes shapes you author yourself: a filled rounded rect
with the label inside, a drop shadow for depth, a pastel palette. An `aws4`
diagram breaks three of those assumptions, and every spacing rule changes as a
result.

1. **The label lives outside the shape.** AWS resource icons are fixed 60×60
   tiles with `verticalLabelPosition=bottom;verticalAlign=top`, so the text sits
   *below* the tile, on the canvas, and is usually **wider than the tile**.
   Collision detection on `x, y, width, height` therefore misses the collisions
   that actually make an AWS diagram unreadable. You must collide on the
   **effective footprint**: the union of the tile and its label block.
2. **The icon is the colour.** The fill is an official service-category colour
   with a gradient, not a palette pastel, and the glyph is painted with
   `strokeColor=#ffffff`. The generic contrast table does not apply to the tile.
   It applies only to plain rects you add for non-AWS actors.
3. **The icons are flat by design.** AWS Architecture Icons carry no shadow.

## Overrides against the generic checklist

| Generic rule | AWS override | Reason |
|---|---|---|
| `shadow=1;` on all primary shapes | **No shadow on any `mxgraph.aws4.*` cell**, icons and group containers alike. Shadow is allowed only on plain rects representing non-AWS actors (user device, external SaaS, CI). | Official AWS icons are flat. A shadow on a gradient tile reads as a rendering artefact. |
| Palette `#DAE8FC` / `#D5E8D4` / `#FFF2CC` … | **AWS service-category colours** (table below) with `gradientDirection=north` and `strokeColor=#ffffff` on every `resourceIcon`. | `strokeColor=none` paints the glyph black instead of white. This is the single most common aws4 styling bug. |
| `fontColor=#333333` on light fills | **`fontColor=#232F3E`** for icon labels, because the label sits on the canvas and not on the fill. White text only inside a dark tile or a dark plain rect. | AWS deck colour; `#333333` is not an AWS colour. |
| `container=1;collapsible=1;` | AWS groups: `container=1;collapsible=0;recursiveResize=0;pointerEvents=0;` plus the 16-point perimeter and `verticalAlign=top;align=left;spacingLeft=30;`. | `spacingLeft=30` clears the `grIcon` badge. A collapsible AWS Cloud boundary collapses the whole diagram on a stray click. |
| "Consistent spacing, 60–80px gaps" | **Horizontal pitch ≥ 160px, vertical pitch ≥ 150px** between 60×60 icon centres for a two-line label. Add 30px of vertical pitch per extra label line, and 40px of horizontal pitch per 8 characters beyond 26 on the longest line. | A 60px tile with a 4-line label occupies roughly 170 × 180px. 80px gaps guarantee overlap. |
| Resize shapes to fit the layout | **Never resize an aws4 icon.** It is `aspect=fixed` at 60×60. Shorten the label or add space. | Resizing distorts the official icon. |
| — | **Nesting order is fixed:** AWS Cloud → Region → VPC → Subnet (availability zone) → service. A VPC outside a Region, or a Lambda inside a subnet it does not live in, is a correctness error, not a style one. | The container tells the reader the trust and failure boundary. |
| — | **Every stencil name must exist upstream.** Verify `resIcon` / `grIcon` / `shape` against draw.io's own `Sidebar-AWS4.js` and `Sidebar-AWS4b.js`. An unknown name renders as a blank rectangle and the diagram silently loses an icon. | Guessed names are the second most common aws4 bug. Known traps: ECR is `ecr`, not `elastic_container_registry`; Budgets is `budgets_2`; ACM is `certificate_manager_3`; AgentCore is `bedrock_agentcore`, distinct from `bedrock`. |

## Critique checklist

### 1. Structure (must pass — blank-file prevention)

- [ ] XML starts with `<mxfile>` wrapping `<diagram>` wrapping `<mxGraphModel>`
- [ ] `background="none"` set on every `<mxGraphModel>` (transparent, not white)
- [ ] Cells `id="0"` and `id="1" parent="0"` present on every page
- [ ] At least 2 layers per page (content + annotations), both `parent="0"`
- [ ] All cell IDs unique within a page
- [ ] All `parent` references point to existing cells
- [ ] All `source` / `target` on edges point to existing vertices
- [ ] Every edge `mxCell` contains an `<mxGeometry relative="1" as="geometry"/>` child, even with no waypoints
- [ ] Every `resIcon`, `grIcon` and `shape` name exists in the upstream aws4 stencil set

### 2. Layout quality

- [ ] All `x`, `y` coordinates are multiples of 10
- [ ] All aws4 icons are exactly 60×60
- [ ] No **effective footprint** collision: compute the label block below each icon and require ≥ 20px clearance between footprints of siblings
- [ ] Horizontal pitch ≥ 160px, vertical pitch ≥ 150px between icon centres (see the override table for longer labels)
- [ ] Logical flow direction: external actor → edge → region → service, left to right; tiers top to bottom
- [ ] Container boundaries have ≥ 20px padding around every child footprint, and ≥ 30px above the first row to clear the group header
- [ ] Title annotation at top-left, on the annotations layer
- [ ] Group containers do not overlap each other

### 3. Edge and connection quality (critical — prevents ugly routing)

- [ ] **Every** edge uses `rounded=1;jettySize=auto;` — no sharp 90° bends
- [ ] Primary flow edges use `strokeWidth=2;` or more; secondary wiring `strokeWidth=1;`
- [ ] Edges between non-aligned shapes specify `exitX/exitY/entryX/entryY`
- [ ] No edge passes through a shape; reroute, add waypoints, or drop the edge to group level. **(eye + routing pass)** The critique script does not check this — run the routing pass in "Routing verification"
- [ ] A cross-group edge that would traverse 2+ icon rows is drawn group-to-group, with its per-component detail on a drill-down page
- [ ] Crossing edges use `jumpStyle=arc;jumpSize=16;`
- [ ] Return and response edges use `dashed=1;dashPattern=8 4;`
- [ ] Asynchronous or event-driven edges are visually distinct from request/response
- [ ] Edge labels carry `labelBackgroundColor=#FFFFFF;` so they stay readable where they cross a line
- [ ] Edge labels do not sit on top of a shape footprint
- [ ] Count the edges. More than about 35 on one page is a signal to split the page, not to re-route

### 4. Visual quality

- [ ] No `shadow=1` on any `mxgraph.aws4.*` cell (AWS override)
- [ ] `html=1;` on every labelled cell; `<b>` for titles and group headers
- [ ] Icon label font ≥ 10pt; edge label font ≥ 9pt; group header ≥ 12pt
- [ ] Icon labels are at most **2 lines of at most 26 characters**. Detail belongs in a note or the legend, not under the icon
- [ ] Every `resourceIcon` has `strokeColor=#ffffff` and `gradientDirection=north`
- [ ] Fill and gradient come from the AWS category table — no invented hex
- [ ] `fontColor` explicitly set: `#232F3E` for icon labels, `#FFFFFF` for text inside a dark fill
- [ ] Group headers use `fontStyle=1;`
- [ ] Group stroke colour matches the dominant service category inside it

### 5. Sophistication

- [ ] Related services grouped in AWS group containers, nested in the correct order
- [ ] Semantic layers used; annotations, legend and notes are not on the content layer
- [ ] Colour coding is consistent and meaningful: the category colour of the service, never a decorative choice
- [ ] Legend present when 3+ categories appear, listing what the numbered flows mean
- [ ] Numbered flow markers on the primary path, as in the AWS Solutions reference diagrams
- [ ] `<object>` metadata where a cell needs machine-readable attributes
- [ ] Multi-page drill-down once a page carries 10+ major elements: one overview page plus one page per subsystem

### 6. Platform compatibility

- [ ] Azure DevOps: export PNG, not SVG — SVG rendering is broken there
- [ ] GitHub: `.drawio.svg` with `--embed-diagram` keeps it editable
- [ ] Transparent background for clean embedding in light and dark themes
- [ ] Open with the AWS library enabled: `https://app.diagrams.net/?libs=aws4`

## Routing verification

The critique script reads edge *style* only. draw.io's orthogonal router does not
avoid obstacles, so after the critique passes, prove that no hand-placed waypoint
segment crosses a shape. This walks every `<mxPoint>` polyline segment against the
absolute footprint of every non-container vertex and reports crossings:

```python
import xml.etree.ElementTree as ET, sys
sys.path.insert(0, "docs/diagrams/tools")
from critique_drawio import footprint  # reuse the footprint model

root = ET.parse(sys.argv[1]).getroot()
bad = 0
for d in root.findall("diagram"):
    r = d.find("mxGraphModel/root")
    cells = {c.get("id"): c for c in r.findall("mxCell")}

    def absxy(cid):                      # resolve nested container offsets
        x = y = 0.0
        cur = cells.get(cid)
        while cur is not None and cur.get("vertex") == "1":
            g = cur.find("mxGeometry")
            if g is None:
                break
            x += float(g.get("x", 0)); y += float(g.get("y", 0))
            cur = cells.get(cur.get("parent"))
        return x, y

    fps = {}
    for c in r.findall("mxCell"):
        if c.get("vertex") != "1" or "container=1" in (c.get("style") or ""):
            continue
        fp = footprint(c)
        if not fp:
            continue
        parent = cells.get(c.get("parent"), ET.Element("x"))
        px, py = absxy(c.get("parent")) if parent.get("vertex") == "1" else (0.0, 0.0)
        fps[c.get("id")] = (fp[0] + px, fp[1] + py, fp[2], fp[3])

    for e in r.findall("mxCell"):
        if e.get("edge") != "1":
            continue
        pts = [(float(p.get("x")), float(p.get("y")))
               for p in e.findall("mxGeometry/Array/mxPoint")]
        for i in range(len(pts) - 1):
            (x1, y1), (x2, y2) = pts[i], pts[i + 1]
            for cid, (fx, fy, fw, fh) in fps.items():
                if cid in (e.get("source"), e.get("target")):
                    continue
                if (min(x1, x2) <= fx + fw and fx <= max(x1, x2)
                        and min(y1, y2) <= fy + fh and fy <= max(y1, y2)):
                    print(f"{d.get('name')}: edge {e.get('id')} crosses {cid}")
                    bad += 1
print("crossings:", bad or "none")
sys.exit(1 if bad else 0)
```

It verifies only edges that carry explicit waypoints — the long-haul ones you
routed by hand. Short edges between adjacent neighbours have nothing to cross;
still open the file in a renderer to confirm when one is available.

## AWS service-category colours

Every `resourceIcon` uses `gradientDirection=north` and `strokeColor=#ffffff`.

| Category | `fillColor` | `gradientColor` | Services |
|---|---|---|---|
| Compute | `#D05C17` | `#F78E04` | EC2, ECS, EKS, Fargate, Lambda, ECR |
| Storage | `#277116` | `#60A337` | S3, EBS, EFS, Glacier |
| Database | `#3334B9` | `#4D72F3` | RDS, DynamoDB, ElastiCache, Redshift |
| Networking and content delivery | `#5A30B5` | `#945DF2` | CloudFront, Route 53, ELB, API Gateway, VPC |
| Security, identity, compliance | `#C7131F` | `#F54749` | IAM, Cognito, KMS, WAF, Certificate Manager |
| Application integration | `#BC1356` | `#F54749` | SQS, SNS, EventBridge, Step Functions, SES |
| Management and governance | `#BC1356` | `#F54749` | CloudWatch, CloudFormation, Systems Manager, Budgets |
| Machine learning | `#116D5B` | `#4AB29A` | SageMaker, Bedrock, AgentCore, IoT Core |
| Developer tools | `#5A30B5` | `#945DF2` | CodePipeline, CodeBuild, CodeDeploy |

Dedicated shapes (`users`, `user`, `mobile_client`, `corporate_data_center`) are
not `resourceIcon`. They keep `fillColor=#232F3E;strokeColor=none;`.

## Group container styles

All group styles share the 16-point perimeter:

```
points=[[0,0],[0.25,0],[0.5,0],[0.75,0],[1,0],[1,0.25],[1,0.5],[1,0.75],[1,1],[0.75,1],[0.5,1],[0.25,1],[0,1],[0,0.75],[0,0.5],[0,0.25]];
```

| Boundary | `grIcon` | `strokeColor` | `fontColor` | `dashed` |
|---|---|---|---|---|
| AWS Cloud | `group_aws_cloud_alt` | `#232F3E` | `#232F3E` | 0 |
| Region | `group_region` | `#00A4A6` | `#147EBA` | 1 |
| VPC | `group_vpc` | `#8C4FFF` | `#8C4FFF` | 0 |
| Public subnet | `group_security_group` | `#7AA116` | `#248814` | 0 |
| Private subnet | `group_security_group` | `#00A4A6` | `#147EBA` | 0 |
| Logical grouping (stack, service boundary) | none — plain rect | category colour | category colour | 0 |

A stack or logical boundary is a plain `rounded=0` rect with
`fillColor=none;container=1;collapsible=0;pointerEvents=0;recursiveResize=0;verticalAlign=top;align=left;spacingLeft=10;fontStyle=1;`.
Do not use `grIcon` for something that is not a real AWS boundary.

## Contrast reference for non-AWS cells

Plain rects you add for actors, notes and legends:

| Fill | `fontColor` | Used for |
|---|---|---|
| `#F2F3F3` | `#232F3E` | External actor (browser, CI) |
| `#FFF7E6` | `#7A5B10` | External paid service |
| `#F7FAFD` | `#232F3E` | Note and legend panel |
| `#E6F6F7` | `#147EBA` | Non-terminal status chip |
| `#E9F3D2` | `#3F6212` | Success status chip |
| `#FDE8E8` | `#B3222E` | Failure status chip |
| `#232F3E` | `#FFFFFF` | Dark header band |

## Auto-fix patterns

| Issue | Fix |
|---|---|
| Missing `rounded=1` on edge | Add `rounded=1;jettySize=auto;` |
| `shadow=1` on an aws4 cell | Remove it (AWS override) |
| Missing layers | Add `<mxCell id="layer-notes" value="Annotations" parent="0"/>` and move title, legend and notes onto it |
| `background` not set | Add `background="none"` to `<mxGraphModel>` |
| `strokeColor=none` on a `resourceIcon` | Change to `strokeColor=#ffffff` |
| Icon not 60×60 | Reset `width` and `height` to 60; fix the layout instead of the icon |
| Label longer than 2 lines | Move the detail into a note cell or the legend; keep the service name plus one qualifier |
| Footprint collision | Increase pitch to the minimum, or shorten the label — never shrink the icon |
| Child escapes its container | Grow the container, or move the child; keep 20px padding |
| Coordinate not on the grid | Round to the nearest 10 |
| Unknown stencil name | Look it up in `Sidebar-AWS4.js`; do not guess |
| Crossing edges with no jump | Add `jumpStyle=arc;jumpSize=16;` |
| More than ~35 edges on a page | Split into an overview page plus subsystem pages |
| Edge threads through 2+ icon rows to reach another group | Draw it group-to-group; move the per-component wiring to a drill-down page |
| Waypoint segment crosses a shape (routing pass) | Reroute through a reserved corridor (≥ 40px group gap, or the band above/below the group rows) |
| Icon lost during a re-layout | Diff the `resIcon` name set before and after; the set must be unchanged |

## Attribution

Adapted from the Draw.io Diagram Quality Critique skill
([listing](https://mcpmarket.com/tools/skills/draw-io-diagram-quality-critique)).
The checklist structure and the auto-fix table follow that skill; the AWS
overrides, the effective-footprint collision model, the category colour table,
the stencil-name verification step, the routing-verification pass and the
"Lessons from use" section are additions for the `aws4` stencil set, drawn from
building and re-spacing the SimTJ City diagram. Content was rephrased for
compliance with licensing restrictions.

Stencil names are verified against
[jgraph/drawio](https://github.com/jgraph/drawio) `Sidebar-AWS4.js` and
`Sidebar-AWS4b.js`.
