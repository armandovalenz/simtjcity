"""Static checks of the ARM64 runtime Dockerfile (tasks 13.1, 13.3; Requirements 8.4, 12.1).

The image build itself is environment-dependent (Docker and network); it was run once by hand
with ``docker buildx build --platform linux/arm64 -f services/agents/planning/Dockerfile .``.
"""

import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
SECRET_WORDS = re.compile(r"(SECRET|TOKEN|PASSWORD|CREDENTIAL|ACCESS_KEY|MODEL_ID|AWS_)", re.I)


def _instructions() -> list[str]:
    """Logical Dockerfile instructions: comments dropped, ``\\`` continuations joined."""
    out: list[str] = []
    pending = ""
    for raw in (HERE / "Dockerfile").read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.endswith("\\"):
            pending += line[:-1].strip() + " "
            continue
        out.append(pending + line)
        pending = ""
    assert pending == ""
    return out


INSTRUCTIONS = _instructions()


def _keyword(line: str) -> str:
    return line.split(maxsplit=1)[0].upper()


def test_every_stage_is_linux_arm64() -> None:
    stages = [line for line in INSTRUCTIONS if _keyword(line) == "FROM"]
    assert len(stages) == 3 and all("--platform=linux/arm64" in line for line in stages)


def test_the_final_stage_runs_as_a_non_root_user() -> None:
    last_from = max(i for i, line in enumerate(INSTRUCTIONS) if _keyword(line) == "FROM")
    users = [line.split()[1] for line in INSTRUCTIONS[last_from:] if _keyword(line) == "USER"]
    assert users and users[-1] not in ("root", "0")


def test_no_secret_credential_or_model_id_in_env_or_arg() -> None:
    settings = [line for line in INSTRUCTIONS if _keyword(line) in ("ENV", "ARG")]
    assert settings  # the check is not vacuous
    for line in settings:
        names = re.findall(r"([A-Za-z_][A-Za-z0-9_]*)=", line) or line.split()[1:2]
        for name in names:
            assert not SECRET_WORDS.search(name), line
    joined = " ".join(INSTRUCTIONS).lower()
    assert "anthropic." not in joined and "claude" not in joined


def test_no_evals_in_the_image_and_the_entrypoint_is_the_agent_app() -> None:
    copies = [line for line in INSTRUCTIONS if _keyword(line) == "COPY"]
    assert not [line for line in copies if "evals" in line]
    assert "EXPOSE 8080" in INSTRUCTIONS
    assert (
        _keyword(INSTRUCTIONS[-1]) == "CMD" and "simtj_planning_agent.agent.app" in INSTRUCTIONS[-1]
    )
    assert any("uv sync --frozen --no-dev" in line for line in INSTRUCTIONS)
    ignore = (HERE / "Dockerfile.dockerignore").read_text(encoding="utf-8").splitlines()
    assert ignore[ignore.index("*")] == "*"  # allowlist context: everything else is excluded
    assert not [line for line in ignore if line.startswith("!") and "evals" in line]
