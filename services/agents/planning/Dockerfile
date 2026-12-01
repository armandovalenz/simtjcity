# syntax=docker/dockerfile:1.7
# Planning_Agent runtime image for Amazon Bedrock AgentCore Runtime (task 13.1).
# Linux ARM64 only. Build from the repository root (no push, no deploy):
#   docker buildx build --platform linux/arm64 -f services/agents/planning/Dockerfile .
# The build context is narrowed by Dockerfile.dockerignore next to this file.
# No secret, credential or model ID is baked in: BEDROCK_MODEL_ID, AWS_REGION and
# SIMTJ_ENV_NAME are set by the runtime configuration (infra IR-015), never here.

FROM --platform=linux/arm64 ghcr.io/astral-sh/uv:0.10.11 AS uv

FROM --platform=linux/arm64 python:3.12-slim AS build
COPY --from=uv /uv /usr/local/bin/uv
WORKDIR /src
COPY pyproject.toml uv.lock ./
COPY packages/contracts/python packages/contracts/python
COPY services/agents/planning/pyproject.toml services/agents/planning/README.md services/agents/planning/
COPY services/agents/planning/src services/agents/planning/src
# The Causal_Wording_List has one source, the contract fixture; build.py copies it into the
# Lambda zips and this copies it into the package data directory (guard/wording.py PACKAGED_PATH)
# before `uv sync`, so it lands in site-packages. Without it every proposal fails (gap A-14).
COPY packages/contracts/fixtures/wording/banned-wording.json \
     services/agents/planning/src/simtj_planning_agent/data/banned-wording.json
# The SUMO knowledge base for the AI Helper (helper/knowledge.py). One source in the repository;
# this copies it into the package data directory so it lands in site-packages. helper/knowledge.py
# indexes only the topic files 00 to 06 of each locale, so the README and source lists ride along
# harmlessly. Without it `lookup_sumo_term` answers from the short glossary only.
COPY services/agents/planning/knowledge/sumo \
     services/agents/planning/src/simtj_planning_agent/data/knowledge/sumo
# uv resolves the whole workspace, so the other members' manifests must exist; only their
# pyproject.toml files are copied (the Dockerfile.dockerignore allowlist), never their code.
COPY services/agents/evaluation/pyproject.toml services/agents/evaluation/
COPY packages/demand/pyproject.toml packages/demand/
COPY containers/sumo-runner/pyproject.toml containers/sumo-runner/
COPY packages/geospatial/prep/pyproject.toml packages/geospatial/prep/
COPY services/realtime/python/pyproject.toml services/realtime/python/
RUN UV_PROJECT_ENVIRONMENT=/opt/venv uv sync --frozen --no-dev --no-editable \
      --package simtj-planning-agent \
 && find /opt/venv -name 'test_*.py' -path '*simtj_planning_agent*' -delete \
 && rm -rf /opt/venv/lib/python3.12/site-packages/simtj_planning_agent/testing \
           /opt/venv/lib/python3.12/site-packages/simtj_planning_agent/evals \
 && test -s /opt/venv/lib/python3.12/site-packages/simtj_planning_agent/data/banned-wording.json \
 && test -s /opt/venv/lib/python3.12/site-packages/simtj_planning_agent/data/knowledge/sumo/en-US/00-sumo-vs-simtj-city.md \
 && test -s /opt/venv/lib/python3.12/site-packages/simtj_planning_agent/data/knowledge/sumo/es-MX/00-sumo-vs-simtj-city.md

FROM --platform=linux/arm64 python:3.12-slim
RUN groupadd --system --gid 10001 planning \
 && useradd --system --uid 10001 --gid planning --no-create-home planning
COPY --from=build /opt/venv /opt/venv
ENV PATH="/opt/venv/bin:${PATH}" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
USER planning
EXPOSE 8080
# BedrockAgentCoreApp serves /invocations and /ping on port 8080.
CMD ["python", "-m", "simtj_planning_agent.agent.app"]
