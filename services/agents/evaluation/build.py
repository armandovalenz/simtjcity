"""Package the two Lambda artifacts (task 15.2, Requirements 5.3, 18.5; design EA-19).

    uv run python services/agents/evaluation/build.py [--out DIR] [--dependencies install|skip]

Writes ``evaluation-api.zip`` and ``evaluation-worker.zip`` (the infra inventory component IDs)
for ``python3.12`` on ``arm64``. Both hold the same code, so ``PROMPT_VERSION`` and
``TOOL_SET_VERSION`` computed from a zip equal the runtime image's. Entries are sorted and carry a
fixed timestamp and mode, so two builds are byte-identical. Nothing is uploaded or deployed.

Handlers: ``simtj_evaluation_agent.api.handler.lambda_handler`` and
``simtj_evaluation_agent.worker.handler.lambda_handler``.
"""

import argparse
import hashlib
import subprocess
import tempfile
import tomllib
import zipfile
from pathlib import Path
from typing import Final

SERVICE_DIR: Final = Path(__file__).resolve().parent
REPO_ROOT: Final = SERVICE_DIR.parents[2]
PACKAGE_SRC: Final = SERVICE_DIR / "src" / "simtj_evaluation_agent"
CONTRACTS_SRC: Final = REPO_ROOT / "packages" / "contracts" / "python" / "src" / "simtj_contracts"
DEFAULT_OUT: Final = SERVICE_DIR / "dist"
COMPONENTS: Final = {
    "evaluation-api": "simtj_evaluation_agent.api.handler.lambda_handler",
    "evaluation-worker": "simtj_evaluation_agent.worker.handler.lambda_handler",
}
# The Lambdas never import the Strands runtime, so its packages stay in the runtime image only.
RUNTIME_ONLY_DEPENDENCIES: Final = ("strands-agents", "bedrock-agentcore")
FIXED_TIME: Final = (1980, 1, 1, 0, 0, 0)
# Directories left out of each package: the dataset and fakes, and the contracts' code generators.
EVALUATION_EXCLUDED: Final = frozenset({"evals", "testing", "__pycache__", ".pytest_cache"})
CONTRACTS_EXCLUDED: Final = frozenset({"tools", "__pycache__", ".pytest_cache"})


# Modules that import the Strands SDK: they belong to the runtime image, not the Lambdas.
RUNTIME_ONLY_MODULES: Final = frozenset(
    {
        "agent/app.py",
        "agent/budget_hook.py",
        "agent/recorded_model.py",
        "tools/toolset.py",
    }
)


def _excluded(path: Path, root: Path, excluded_dirs: frozenset[str]) -> bool:
    parts = path.relative_to(root).parts
    return (
        any(p in excluded_dirs for p in parts[:-1])
        or path.relative_to(root).as_posix() in RUNTIME_ONLY_MODULES
        or path.name.startswith("test_")
        or path.suffix == ".pyc"
    )


def source_files(
    package_dir: Path, arc_root: str, excluded_dirs: frozenset[str]
) -> dict[str, bytes]:
    files: dict[str, bytes] = {}
    for path in sorted(package_dir.rglob("*")):
        if path.is_file() and not _excluded(path, package_dir, excluded_dirs):
            files[f"{arc_root}/{path.relative_to(package_dir).as_posix()}"] = path.read_bytes()
    return files


def lambda_requirements() -> list[str]:
    """Pinned runtime dependencies of the Lambdas, read from the two pyproject files."""
    evaluation = tomllib.loads((SERVICE_DIR / "pyproject.toml").read_text())["project"]
    contracts = tomllib.loads((CONTRACTS_SRC.parents[1] / "pyproject.toml").read_text())["project"]
    pins = [*evaluation["dependencies"], *contracts["dependencies"]]
    kept = [p for p in pins if not p.startswith(("simtj-", *RUNTIME_ONLY_DEPENDENCIES))]
    assert all("==" in p for p in kept), "every dependency must be pinned"
    return sorted(set(kept))


def install_dependencies(target: Path) -> dict[str, bytes]:
    """``uv pip install`` the pins for Lambda's platform (needs network access to the index)."""
    with tempfile.TemporaryDirectory() as scratch:
        requirements = Path(scratch) / "requirements.txt"
        requirements.write_text("\n".join(lambda_requirements()) + "\n")
        subprocess.run(  # noqa: S603 - fixed argument list, no shell
            [
                "uv",
                "pip",
                "install",
                "--python-platform",
                "aarch64-manylinux2014",
                "--python-version",
                "3.12",
                "--no-compile",
                "--target",
                str(target),
                "--requirement",
                str(requirements),
            ],
            check=True,
        )
    files: dict[str, bytes] = {}
    for path in sorted(target.rglob("*")):
        if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".pyc":
            files[path.relative_to(target).as_posix()] = path.read_bytes()
    return files


def write_zip(path: Path, files: dict[str, bytes]) -> str:
    """Sorted entries, fixed timestamp and mode: the same inputs give the same bytes."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name in sorted(files):
            info = zipfile.ZipInfo(name, FIXED_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            info.create_system = 3  # unix, so the mode above is read the same everywhere
            archive.writestr(info, files[name], compresslevel=9)
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build(out_dir: Path = DEFAULT_OUT, dependencies: str = "install") -> dict[str, str]:
    code = {
        **source_files(CONTRACTS_SRC, "simtj_contracts", CONTRACTS_EXCLUDED),
        **source_files(PACKAGE_SRC, "simtj_evaluation_agent", EVALUATION_EXCLUDED),
    }
    vendored: dict[str, bytes] = {}
    if dependencies == "install":
        with tempfile.TemporaryDirectory() as target:
            vendored = install_dependencies(Path(target))
    digests: dict[str, str] = {}
    for component in COMPONENTS:
        digests[component] = write_zip(out_dir / f"{component}.zip", {**vendored, **code})
    return digests


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--dependencies", choices=("install", "skip"), default="install")
    args = parser.parse_args()
    for component, digest in build(args.out, args.dependencies).items():
        print(f"{component}.zip sha256={digest} handler={COMPONENTS[component]}")


if __name__ == "__main__":
    main()
