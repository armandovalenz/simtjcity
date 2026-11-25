"""Guards the image build: every workspace member and dependency must be COPYed."""

from __future__ import annotations

import re
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCKERFILE = ROOT / "containers/sumo-runner/Dockerfile"
DOCKERIGNORE = ROOT / "containers/sumo-runner/Dockerfile.dockerignore"
RUNNER = "containers/sumo-runner"


def _load(path: str) -> dict:
    return tomllib.loads((ROOT / path / "pyproject.toml").read_text())


def _members() -> dict[str, str]:
    members = _load(".")["tool"]["uv"]["workspace"]["members"]
    return {_load(m)["project"]["name"]: m for m in members}


def _dep_name(spec: str) -> str:
    return re.split(r"[<>=!~\[; ]", spec, maxsplit=1)[0]


def _transitive(name: str, members: dict[str, str]) -> set[str]:
    seen: set[str] = set()
    stack = [name]
    while stack:
        cur = stack.pop()
        for dep in _load(members[cur])["project"].get("dependencies", []):
            dn = _dep_name(dep)
            if dn in members and dn not in seen:
                seen.add(dn)
                stack.append(dn)
    return seen


def _copied() -> list[str]:
    paths: list[str] = []
    for line in DOCKERFILE.read_text().splitlines():
        if line.startswith("COPY ") and "--from" not in line:
            parts = line.split()[1:]
            paths.extend(p.rstrip("/") for p in parts[:-1])
    return paths


def _covered(member: str, copied: list[str], need_dir: bool) -> bool:
    for c in copied:
        if member == c or member.startswith(c + "/"):
            return True
        if not need_dir and c == f"{member}/pyproject.toml":
            return True
    return False


def test_every_workspace_member_is_copied() -> None:
    copied = _copied()
    missing = [m for m in _members().values() if not _covered(m, copied, False)]
    assert missing == []


def test_transitive_dependencies_are_copied_in_full() -> None:
    members = _members()
    copied = _copied()
    needed = _transitive("simtj-sumo-runner", members)
    assert {"simtj-contracts", "simtj-geoprep", "simtj-demand", "simtj-realtime"} <= needed
    missing = [members[n] for n in needed if not _covered(members[n], copied, True)]
    assert missing == []
    assert _covered(RUNNER, copied, True)


def test_dockerignore_allows_every_copied_path() -> None:
    allowed = {
        line[1:].strip().rstrip("/")
        for line in DOCKERIGNORE.read_text().splitlines()
        if line.startswith("!")
    }
    unallowed = [c for c in _copied() if not any(c == a or c.startswith(a + "/") for a in allowed)]
    assert unallowed == []
