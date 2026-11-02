#!/usr/bin/env python3
"""Insert a uniform owner/orchestrator banner after the H1 in each spec tasks.md.

Idempotent: skips a file that already has the banner. Source of truth for
ownership is .kiro/steering/structure.md; this mirrors that table.
"""

from __future__ import annotations

import pathlib

SPECS = pathlib.Path(__file__).resolve().parents[1] / ".kiro" / "specs"

OWNER = {
    "data-contracts": "contracts-agent",
    "infrastructure-security": "infra-agent",
    "repo-scaffold": "infra-agent",
    "geospatial-persistence": "geo-agent",
    "synthetic-demand": "geo-agent",
    "2d-editor": "map-editor-agent",
    "simulation-lifecycle": "simulation-agent",
    "realtime-mqtt": "realtime-agent",
    "3d-playback": "3d-agent",
    "ai-planning-agent": "planning-agent",
    "ai-evaluation-agent": "evaluation-agent",
    "web-shell-auth": "web-shell-agent",
    "scenario-comparison": "comparison-agent",
    "integrated-e2e": "integration-owner",
}

MARKER = "> **Owner:**"


def banner(owner: str) -> list[str]:
    return [
        "",
        f"> **Owner:** `{owner}` — this spec's owned paths are in `.kiro/steering/structure.md`.",
        f"> Run these tasks as `{owner}` (agent picker), or let "
        "`simtj-orchestrator` dispatch them.",
        "> An agent whose owned paths differ must delegate to the owner, not edit across the",
        '> boundary. Cross-owner needs go through the "Requests to other owners" flow, and any',
        "> `packages/contracts` change merges first as its own PR. (See `agent-coordination.md`.)",
    ]


def main() -> None:
    for spec, owner in sorted(OWNER.items()):
        f = SPECS / spec / "tasks.md"
        if not f.exists():
            print(f"MISSING {f}")
            continue
        text = f.read_text(encoding="utf-8")
        if MARKER in text:
            print(f"skip (already has banner): {spec}")
            continue
        lines = text.split("\n")
        out: list[str] = []
        done = False
        for ln in lines:
            out.append(ln)
            if not done and ln.startswith("# "):
                out.extend(banner(owner))
                done = True
        if not done:
            out = banner(owner)[1:] + [""] + lines
        f.write_text("\n".join(out), encoding="utf-8")
        print(f"banner added: {spec} -> {owner}")


if __name__ == "__main__":
    main()
