# syntax=docker/dockerfile:1
# Evaluation_Agent runtime image for Amazon Bedrock AgentCore Runtime (linux/arm64).
# Build context: the repository root. Nothing is pushed by this file.
#   docker buildx build --platform linux/arm64 -f services/agents/evaluation/Dockerfile \
#     -t simtj-evaluation-agent:local --load .
# No secret, credential, model ID or region is baked in: BEDROCK_MODEL_ID, API_BASE_URL_PARAMETER
# and AWS_REGION are supplied by the runtime configuration. The image holds no evals/ content,
# no test file and no fake.
ARG PYTHON_IMAGE=python:3.12-slim-bookworm@sha256:935c3c5b12357a7e10caa9c1e6ca5692344d97cf229832ef584be2cec9fc03df
ARG UV_IMAGE=ghcr.io/astral-sh/uv:0.10.11@sha256:3472e43b4e738cf911c99d41bb34331280efad54c73b1def654a6227bb59b2b4
FROM --platform=linux/arm64 ${UV_IMAGE} AS uv
FROM --platform=linux/arm64 ${PYTHON_IMAGE} AS build
COPY --from=uv /uv /usr/local/bin/uv
WORKDIR /src
COPY pyproject.toml uv.lock ./
COPY packages/contracts/python packages/contracts/python
COPY services/agents/evaluation services/agents/evaluation
# Workspace members that are not installed still have to exist for `uv sync --frozen`.
COPY services/agents/planning/pyproject.toml services/agents/planning/pyproject.toml
COPY packages/demand/pyproject.toml packages/demand/pyproject.toml
COPY containers/sumo-runner/pyproject.toml containers/sumo-runner/pyproject.toml
COPY packages/geospatial/prep/pyproject.toml packages/geospatial/prep/pyproject.toml
COPY services/realtime/python/pyproject.toml services/realtime/python/pyproject.toml
RUN UV_PROJECT_ENVIRONMENT=/opt/simtj/venv UV_LINK_MODE=copy \
    uv sync --frozen --no-dev --no-editable --package simtj-evaluation-agent

FROM --platform=linux/arm64 ${PYTHON_IMAGE}
COPY --from=build /opt/simtj/venv /opt/simtj/venv
ENV PATH=/opt/simtj/venv/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
RUN useradd --uid 10001 --no-create-home simtj
USER 10001
EXPOSE 8080
# AgentCore Runtime talks to the app on 8080 (/ping and /invocations from BedrockAgentCoreApp).
ENTRYPOINT ["python", "-m", "simtj_evaluation_agent.agent.app"]
