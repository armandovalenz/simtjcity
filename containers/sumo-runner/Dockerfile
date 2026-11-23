# syntax=docker/dockerfile:1
# Sumo_Runner image (design SL-1). Build context: the repository root.
#   docker buildx build --platform linux/arm64 --build-arg SUMO_VERSION=<uv.lock pin> \
#     -t simtj-sumo-runner:local -f containers/sumo-runner/Dockerfile --load .
ARG PYTHON_IMAGE=python:3.12-slim-bookworm@sha256:935c3c5b12357a7e10caa9c1e6ca5692344d97cf229832ef584be2cec9fc03df
ARG UV_IMAGE=ghcr.io/astral-sh/uv:0.10.11@sha256:3472e43b4e738cf911c99d41bb34331280efad54c73b1def654a6227bb59b2b4

FROM --platform=linux/arm64 ${UV_IMAGE} AS uv

FROM --platform=linux/arm64 ${PYTHON_IMAGE} AS build
ARG SUMO_VERSION
COPY --from=uv /uv /usr/local/bin/uv
WORKDIR /src
COPY pyproject.toml uv.lock ./
COPY packages/contracts/python packages/contracts/python
COPY packages/geospatial/prep packages/geospatial/prep
COPY packages/demand packages/demand
COPY services/realtime/python services/realtime/python
# Workspace members that are not installed still have to exist for `uv sync --frozen`.
COPY services/agents/planning/pyproject.toml services/agents/planning/pyproject.toml
COPY services/agents/evaluation/pyproject.toml services/agents/evaluation/pyproject.toml
COPY containers/sumo-runner containers/sumo-runner
RUN python containers/sumo-runner/scripts/check_sumo_pin.py --expected "${SUMO_VERSION:?SUMO_VERSION build argument is required}" uv.lock
RUN UV_PROJECT_ENVIRONMENT=/opt/simtj/venv UV_LINK_MODE=copy \
    uv sync --frozen --no-dev --no-editable --package simtj-sumo-runner

FROM --platform=linux/arm64 ${PYTHON_IMAGE}
ARG SUMO_VERSION
# Shared libraries the eclipse-sumo and osmium wheels link against (found with `ldd`).
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        tini libatomic1 libexpat1 libgl1 libx11-6 libxext6 libxrender1 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /opt/simtj/venv /opt/simtj/venv
COPY fixtures/zona-rio /opt/simtj/fixtures/zona-rio
COPY containers/sumo-runner/entrypoint.sh /usr/local/bin/simtj-entrypoint
ENV PATH=/opt/simtj/venv/bin:$PATH \
    SIMTJ_PINNED_SUMO_VERSION=${SUMO_VERSION} \
    PYTHONDONTWRITEBYTECODE=1
RUN SUMO_HOME="$(python -c 'import sumo; print(sumo.SUMO_HOME)')" \
    && echo "SUMO_HOME=$SUMO_HOME" > /opt/simtj/sumo.env \
    && useradd --uid 10001 --no-create-home simtj
USER 10001
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/simtj-entrypoint"]
CMD ["run"]
