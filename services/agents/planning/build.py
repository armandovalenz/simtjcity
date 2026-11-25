"""Build the two Lambda zips of the planning product agent (task 13.2).

    uv run python services/agents/planning/build.py [--out DIR]

Writes ``planning-api.zip`` and ``planning-worker.zip`` (the infra inventory component IDs) for
``python3.12`` on ``arm64``:

- third-party dependencies are the closure, in the root ``uv.lock``, of what the two handlers
  import (``pydantic``, ``rfc8785``, ``python-ulid``, ``boto3``), each at its locked version,
  installed with ``uv pip install --python-platform aarch64-manylinux2014 --python-version 3.12
  --only-binary :all: --target``;
- ``simtj_contracts`` from the workspace, and ``simtj_planning_agent`` without the agent runtime
  (``agent/``, the HTTP tools), ``testing/``, ``evals/`` and ``test_*.py``, plus the packaged
  ``data/banned-wording.json`` copied from the contract fixture (14.9);
- entries sorted, with a fixed timestamp and permissions, so two builds are byte-identical.

Handlers: ``simtj_planning_agent.api.handler.lambda_handler`` and
``simtj_planning_agent.worker.handler.lambda_handler``. Nothing is uploaded or deployed.
"""

import argparse
import hashlib
import shutil
import subprocess
import sys
import tempfile
import tomllib
import zipfile
from pathlib import Path
from typing import Final

HERE: Final = Path(__file__).resolve().parent
REPO: Final = HERE.parents[2]
LOCK: Final = REPO / "uv.lock"
PACKAGE: Final = HERE / "src/simtj_planning_agent"
CONTRACTS: Final = REPO / "packages/contracts/python/src/simtj_contracts"
WORDING: Final = REPO / "packages/contracts/fixtures/wording/banned-wording.json"
ROOTS: Final = ("pydantic", "rfc8785", "python-ulid", "boto3")
ZIP_TIME: Final = (1980, 1, 1, 0, 0, 0)
HANDLERS: Final = {
    "planning-api": "simtj_planning_agent/api/handler.py",
    "planning-worker": "simtj_planning_agent/worker/handler.py",
}
# The agent runtime, the AI Helper and the HTTP tools run in the AgentCore container, not in a
# Lambda.
EXCLUDED_PARTS: Final = frozenset({"agent", "helper", "testing", "evals", "__pycache__"})
EXCLUDED_FILES: Final = frozenset({"tools/toolset.py", "tools/simtj_client.py"})


def _normal(name: str) -> str:
    return name.lower().replace("_", "-").replace(".", "-")


def locked_requirements() -> list[str]:
    """``name==version`` for the transitive closure of ``ROOTS`` in ``uv.lock``."""
    lock = tomllib.loads(LOCK.read_text(encoding="utf-8"))
    by_name: dict[str, list[dict]] = {}
    for package in lock["package"]:
        by_name.setdefault(_normal(package["name"]), []).append(package)
    wanted: dict[str, str] = {}
    pending = [_normal(r) for r in ROOTS]
    while pending:
        name = pending.pop()
        if name in wanted:
            continue
        versions = by_name.get(name)
        if not versions or len(versions) != 1:
            raise SystemExit(f"uv.lock has {len(versions or [])} entries for {name}")
        package = versions[0]
        if "source" in package and "editable" in package["source"]:
            raise SystemExit(f"{name} is a workspace package, not a dependency")
        wanted[name] = package["version"]
        for dependency in package.get("dependencies", []):
            marker = dependency.get("marker", "")
            if "sys_platform == 'win32'" in marker or "python_full_version < '3.12" in marker:
                continue  # never true on python3.12 / Linux arm64
            pending.append(_normal(dependency["name"]))
    return sorted(f"{name}=={version}" for name, version in wanted.items())


def install_dependencies(target: Path, requirements: list[str]) -> None:
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False) as handle:
        handle.write("\n".join(requirements) + "\n")
        req_file = handle.name
    command = [
        "uv",
        "pip",
        "install",
        "--quiet",
        "--no-deps",
        "--only-binary",
        ":all:",
        "--python-platform",
        "aarch64-manylinux2014",
        "--python-version",
        "3.12",
        "--target",
        str(target),
        "-r",
        req_file,
    ]
    subprocess.run(command, check=True)
    Path(req_file).unlink()


def _package_files(root: Path, arcname_root: str) -> dict[str, bytes]:
    files: dict[str, bytes] = {}
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(root)
        if EXCLUDED_PARTS & set(rel.parts) or path.name.startswith("test_"):
            continue
        if rel.as_posix() in EXCLUDED_FILES or path.suffix in (".pyc", ".mjs"):
            continue
        files[f"{arcname_root}/{rel.as_posix()}"] = path.read_bytes()
    return files


def collect(dependencies: Path) -> dict[str, bytes]:
    files: dict[str, bytes] = {}
    for path in sorted(dependencies.rglob("*")):
        if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".pyc":
            files[path.relative_to(dependencies).as_posix()] = path.read_bytes()
    files.update(_package_files(CONTRACTS, "simtj_contracts"))
    files.update(_package_files(PACKAGE, "simtj_planning_agent"))
    files["simtj_planning_agent/data/banned-wording.json"] = WORDING.read_bytes()
    return files


def write_zip(path: Path, files: dict[str, bytes]) -> None:
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for name in sorted(files):
            info = zipfile.ZipInfo(name, date_time=ZIP_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            info.create_system = 3  # Unix, independent of the build host
            zf.writestr(info, files[name], compresslevel=9)


def build(out: Path) -> dict[str, str]:
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        dependencies = Path(tmp) / "deps"
        install_dependencies(dependencies, locked_requirements())
        files = collect(dependencies)
    digests: dict[str, str] = {}
    for component, handler in HANDLERS.items():
        assert handler in files, f"{handler} missing from the build"
        target = out / f"{component}.zip"
        write_zip(target, files)
        digests[component] = hashlib.sha256(target.read_bytes()).hexdigest()
    return digests


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Build the planning Lambda zips.")
    parser.add_argument("--out", type=Path, default=HERE / "dist")
    args = parser.parse_args(argv)
    if shutil.which("uv") is None:
        print("uv is required")
        return 2
    for component, digest in build(args.out).items():
        print(f"{component}.zip sha256:{digest}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
