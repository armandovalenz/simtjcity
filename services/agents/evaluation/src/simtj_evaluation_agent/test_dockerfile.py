"""Tests for the runtime ``Dockerfile`` (task 15.3, Requirements 5.3, 10.4, 10.5, 13.1)."""

import re
from pathlib import Path

SERVICE = Path(__file__).resolve().parents[2]
DOCKERFILE = (SERVICE / "Dockerfile").read_text()
DOCKERIGNORE = (SERVICE / "Dockerfile.dockerignore").read_text()
SECRET_WORDS = re.compile(r"SECRET|TOKEN|PASSWORD|CREDENTIAL|ACCESS_KEY|API_KEY|PRIVATE", re.I)


def instructions(name: str) -> list[str]:
    """Logical lines of one instruction, with continuations joined."""
    joined = DOCKERFILE.replace("\\\n", " ")
    return [
        line.strip()
        for line in joined.splitlines()
        if line.strip().upper().startswith(name.upper() + " ")
    ]


def test_every_stage_is_linux_arm64() -> None:
    froms = instructions("FROM")
    assert froms and all("--platform=linux/arm64" in line for line in froms)


def test_the_image_runs_as_a_non_root_user() -> None:
    users = instructions("USER")
    assert users and users[-1].split()[1] not in {"root", "0"}


def test_no_secret_credential_model_or_region_in_env_or_arg() -> None:
    for line in [*instructions("ENV"), *instructions("ARG")]:
        assert not SECRET_WORDS.search(line), line
        assert "BEDROCK_MODEL_ID" not in line and "AWS_REGION" not in line, line
        assert not re.search(r"[a-z]{2}-[a-z]+-[0-9]", line), line
    lowered = DOCKERFILE.lower()
    assert "anthropic." not in lowered and "claude" not in lowered


def test_entrypoint_port_and_frozen_install() -> None:
    assert "EXPOSE 8080" in DOCKERFILE
    assert any(
        "simtj_evaluation_agent.agent.app" in line and line.startswith("ENTRYPOINT")
        for line in instructions("ENTRYPOINT")
    )
    run = " ".join(instructions("RUN"))
    assert "uv sync --frozen --no-dev" in run and "--package simtj-evaluation-agent" in run


def test_the_build_context_keeps_the_dataset_tests_and_fakes_out_of_the_image() -> None:
    for excluded in (
        "services/agents/evaluation/evals",
        "services/agents/evaluation/src/simtj_evaluation_agent/evals",
        "services/agents/evaluation/src/simtj_evaluation_agent/testing",
        "**/test_*.py",
    ):
        assert excluded in DOCKERIGNORE.splitlines()
    assert not re.search(r"COPY .*evals", DOCKERFILE)
    assert DOCKERIGNORE.splitlines()[1] == "*"  # an allow-list context
