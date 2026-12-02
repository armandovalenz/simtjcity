#!/usr/bin/env bash
#
# local-agents.sh — build, run and invoke the planning and evaluation agent images on
# a developer machine (an Apple Silicon Mac), run the Spín delegation flow offline, and
# push the images to ECR to read the digests (OPERATOR script).
#
# The images are linux/arm64 only (Amazon Bedrock AgentCore Runtime). They run natively on
# an Apple Silicon Mac. On an Intel Mac Docker emulates arm64 (slow, but it works).
#
# This is a human-at-a-terminal script. Development agents write and syntax-check it; they
# never run build, run, invoke, push or live-eval (no container engine, no AWS credentials).
# Nothing here stores or prints a secret: AWS credentials and the access token are read from
# your environment or your AWS profile at call time and passed to the container by name.
#
# Usage:
#   scripts/local-agents.sh check                    static checks, no Docker, no AWS
#   scripts/local-agents.sh offline                  Spín delegation flow, recorded model, no AWS
#   scripts/local-agents.sh build <planning|evaluation|all>
#   scripts/local-agents.sh run <planning|evaluation>   foreground, port 8080
#   scripts/local-agents.sh ping [planning|evaluation]
#   scripts/local-agents.sh invoke-delegation        sample Spín delegation chat to planning
#   scripts/local-agents.sh push <dev|demo> [tag]    build, push to ECR, print the digests
#   scripts/local-agents.sh digests <dev|demo> <tag> print the digests of pushed images
#   scripts/local-agents.sh live-eval [caseId ...]   helper eval against live Bedrock
#
# Environment (names only; set the values in your shell, never in a file in the repo):
#   AWS_REGION                 default us-west-2
#   AWS_PROFILE                optional; credentials come from `aws configure export-credentials`
#                              when AWS_ACCESS_KEY_ID is unset
#   SIMTJ_ENV_NAME             dev or demo (run planning, invoke)
#   BEDROCK_MODEL_ID           the model of the deployed runtime (run planning and evaluation)
#   API_BASE_URL_PARAMETER     /simtj/<env>/evaluation/apiBaseUrl (run evaluation)
#   HELPER_MEMORY_ID, HELPER_GUARDRAIL_ID, HELPER_GUARDRAIL_VERSION, HELPER_MODEL_ID
#                              the Helper variables of the deployed planning runtime
#   SPIN_DELEGATION_ENABLED    set to true for `run planning` to turn delegation on locally;
#                              default false. Local only; cdk.json (on in dev, off in demo) is unchanged.
#   SIMTJ_ACCESS_TOKEN         a Cognito access token of a dev user (invoke-delegation)
#   SIMTJ_PROJECT_ID, SIMTJ_AREA_ID, SIMTJ_NETWORK_REVISION_ID, SIMTJ_SCENARIO_ID,
#   SIMTJ_SCENARIO_VERSION_ID, SIMTJ_CALLER_SUB
#                              the real ids of a dev project (invoke-delegation)
#   SIMTJ_MESSAGE, SIMTJ_LOCALE  optional message and locale (default en-US)
#   PORT                       host port, default 8080

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
readonly REPO_ROOT

readonly REGION="${AWS_REGION:-us-west-2}"
readonly PORT="${PORT:-8080}"
readonly TOKEN_HEADER="X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token"

usage() {
  sed -n '3,/^set -euo/p' "${BASH_SOURCE[0]}" | sed '$d' | sed 's/^# \{0,1\}//' >&2
}

die() {
  printf 'local-agents: %s\n' "$1" >&2
  exit "${2:-1}"
}

need() {
  command -v "$1" > /dev/null 2>&1 || die "$1 is required but not on PATH" 3
}

require_env() {
  local name
  for name in "$@"; do
    [ -n "${!name:-}" ] || die "set ${name} in your shell (see the header of this script)" 2
  done
}

agent_dockerfile() {
  case "$1" in
    planning | evaluation) printf 'services/agents/%s/Dockerfile' "$1" ;;
    *) die "unknown agent '$1' (planning or evaluation)" 2 ;;
  esac
}

local_tag() { printf 'simtj-%s-agent:local' "$1"; }

# Credentials reach the container as environment variables by NAME (docker -e NAME takes the
# value from this shell). They are never written to a file or printed.
export_credentials() {
  if [ -z "${AWS_ACCESS_KEY_ID:-}" ]; then
    need aws
    eval "$(aws configure export-credentials --format env)"
  fi
  [ -n "${AWS_ACCESS_KEY_ID:-}" ] || die "no AWS credentials (run aws sso login or set AWS_PROFILE)" 2
}

cmd_check() {
  need uv
  cd "${REPO_ROOT}"
  uv lock --check
  # Every COPY source of both Dockerfiles exists and is allowed by the Dockerfile.dockerignore
  # allowlist, so a build does not fail on a missing path.
  python3 - << 'PY'
import fnmatch, pathlib, re, sys

root = pathlib.Path(".")
failed = 0
for agent in ("planning", "evaluation"):
    dockerfile = root / f"services/agents/{agent}/Dockerfile"
    ignore = root / f"services/agents/{agent}/Dockerfile.dockerignore"
    allow = [l[1:].strip() for l in ignore.read_text().splitlines() if l.startswith("!")]
    deny = [l.strip() for l in ignore.read_text().splitlines()
            if l.strip() and not l.startswith(("#", "!", "*")) or l.strip().startswith("**/")]
    text = dockerfile.read_text().replace("\\\n", " ")
    for line in text.splitlines():
        m = re.match(r"\s*COPY\s+(?!--from)(.*)", line)
        if not m:
            continue
        parts = [p for p in m.group(1).split() if not p.startswith("--")]
        for src in parts[:-1]:
            path = root / src
            ok_exists = path.exists()
            ok_allowed = any(
                src == a or src.startswith(a.rstrip("/*") + "/") or a.startswith(src.rstrip("/") + "/")
                or fnmatch.fnmatch(src, a)
                for a in allow
            )
            if not (ok_exists and ok_allowed):
                failed += 1
                print(f"{agent}: COPY source {src}: exists={ok_exists} allowed={ok_allowed}")
    print(f"{agent}: COPY sources checked ({len(allow)} allow rules, {len(deny)} deny rules)")
sys.exit(1 if failed else 0)
PY
  uv run --frozen pytest -q -p no:cacheprovider \
    services/agents/planning/test_dockerfile.py \
    services/agents/evaluation/src/simtj_evaluation_agent/test_dockerfile.py
  printf 'local-agents: static checks passed. A build still needs Docker.\n'
}

cmd_offline() {
  need uv
  cd "${REPO_ROOT}"
  # The whole Spín delegation path with a recorded model and the Fixture_Api FAKE: the Helper
  # offers a delegation, the tools record one request, the reply guard and the eval cases.
  uv run --frozen pytest -q -p no:cacheprovider \
    services/agents/planning/src/simtj_planning_agent/helper/test_delegation.py \
    services/agents/planning/src/simtj_planning_agent/evals/test_helper_eval.py
  # The API side: the helper function, the gateway routes and the Recommendation records.
  if command -v pnpm > /dev/null 2>&1 && node -e 'process.exit(+process.versions.node.split(".")[0] === 24 ? 0 : 1)' 2> /dev/null; then
    pnpm --filter @simtj/api exec vitest run src/handlers/helper-delegation.test.ts
  else
    printf 'local-agents: Node 24 and pnpm are required for the API delegation test; skipped it.\n' >&2
  fi
}

cmd_build() {
  need docker
  cd "${REPO_ROOT}"
  local target="${1:-}" agent
  [ -n "${target}" ] || die "build <planning|evaluation|all>" 2
  for agent in $([ "${target}" = all ] && echo "planning evaluation" || echo "${target}"); do
    docker buildx build --platform linux/arm64 -f "$(agent_dockerfile "${agent}")" \
      -t "$(local_tag "${agent}")" --load .
  done
}

cmd_run() {
  need docker
  local agent="${1:-}"
  [ -n "${agent}" ] || die "run <planning|evaluation>" 2
  agent_dockerfile "${agent}" > /dev/null
  export_credentials
  local -a env_args=(-e AWS_REGION="${REGION}" -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY)
  [ -z "${AWS_SESSION_TOKEN:-}" ] || env_args+=(-e AWS_SESSION_TOKEN)
  if [ "${agent}" = planning ]; then
    require_env SIMTJ_ENV_NAME BEDROCK_MODEL_ID HELPER_MEMORY_ID HELPER_GUARDRAIL_ID \
      HELPER_GUARDRAIL_VERSION
    env_args+=(-e SIMTJ_ENV_NAME -e BEDROCK_MODEL_ID -e HELPER_MEMORY_ID -e HELPER_GUARDRAIL_ID
      -e HELPER_GUARDRAIL_VERSION -e SPIN_DELEGATION_ENABLED="${SPIN_DELEGATION_ENABLED:-false}")
    [ -z "${HELPER_MODEL_ID:-}" ] || env_args+=(-e HELPER_MODEL_ID)
  else
    require_env BEDROCK_MODEL_ID API_BASE_URL_PARAMETER
    env_args+=(-e BEDROCK_MODEL_ID -e API_BASE_URL_PARAMETER)
  fi
  # 127.0.0.1 only: the container has your credentials.
  docker run --rm --platform linux/arm64 -p "127.0.0.1:${PORT}:8080" "${env_args[@]}" \
    "$(local_tag "${agent}")"
}

cmd_ping() {
  need curl
  curl -fsS "http://127.0.0.1:${PORT}/ping"
  printf '\n'
}

cmd_invoke_delegation() {
  need curl
  need python3
  require_env SIMTJ_ACCESS_TOKEN SIMTJ_PROJECT_ID SIMTJ_AREA_ID SIMTJ_NETWORK_REVISION_ID \
    SIMTJ_CALLER_SUB
  # A Spín delegation turn: the Helper answers and, with SPIN_DELEGATION_ENABLED=true in the
  # container, may return a delegateTo* ui action. The request only records the intent; the
  # web app confirms it and the API runs the planning or evaluation agent.
  local body
  body="$(python3 - << 'PY'
import json, os, uuid

request = {
    "projectId": os.environ["SIMTJ_PROJECT_ID"],
    "areaId": os.environ["SIMTJ_AREA_ID"],
    "networkRevisionId": os.environ["SIMTJ_NETWORK_REVISION_ID"],
    "sessionId": str(uuid.uuid4()),
    "idempotencyKey": str(uuid.uuid4()),
    "message": os.environ.get("SIMTJ_MESSAGE", "Interpret my last two completed runs."),
    "locale": os.environ.get("SIMTJ_LOCALE", "en-US"),
    "context": {
        "activeTool": "SELECT",
        "selectedEdgeIds": [],
        "selectedJunctionIds": [],
        "selectedTransitRouteIds": [],
    },
}
for key, env in (("scenarioId", "SIMTJ_SCENARIO_ID"), ("scenarioVersionId", "SIMTJ_SCENARIO_VERSION_ID")):
    if os.environ.get(env):
        request[key] = os.environ[env]
print(json.dumps({
    "operation": "helper.chat",
    "requestId": str(uuid.uuid4()),
    "correlationId": str(uuid.uuid4()),
    "projectId": request["projectId"],
    "caller": {"sub": os.environ["SIMTJ_CALLER_SUB"]},
    "request": request,
}))
PY
)"
  curl -fsS -X POST "http://127.0.0.1:${PORT}/invocations" \
    -H 'Content-Type: application/json' \
    -H @<(printf '%s: %s\n' "${TOKEN_HEADER}" "${SIMTJ_ACCESS_TOKEN}") \
    --data "${body}"
  printf '\n'
}

repository_for() {
  case "$1" in
    dev | demo) printf 'simtj-%s-%s' "$1" "$2" ;;
    *) die "environment must be dev or demo" 2 ;;
  esac
}

cmd_digests() {
  need aws
  local env_name="${1:-}" tag="${2:-}" agent
  [ -n "${env_name}" ] && [ -n "${tag}" ] || die "digests <dev|demo> <tag>" 2
  for agent in planning evaluation; do
    printf '%s_IMAGE_DIGEST=' "$(printf '%s' "${agent}" | tr '[:lower:]' '[:upper:]')"
    aws ecr describe-images --region "${REGION}" \
      --repository-name "$(repository_for "${env_name}" "${agent}")" \
      --image-ids imageTag="${tag}" --query 'imageDetails[0].imageDigest' --output text
  done
}

cmd_push() {
  need docker
  need aws
  need git
  cd "${REPO_ROOT}"
  local env_name="${1:-}" tag="${2:-}" account registry agent
  [ -n "${env_name}" ] || die "push <dev|demo> [tag]" 2
  repository_for "${env_name}" planning > /dev/null
  [ -n "${tag}" ] || tag="$(git rev-parse --short HEAD)"
  # ECR repositories have immutable tags: a tag that exists is not overwritten. Use a new tag.
  account="$(aws sts get-caller-identity --query Account --output text)"
  registry="${account}.dkr.ecr.${REGION}.amazonaws.com"
  aws ecr get-login-password --region "${REGION}" \
    | docker login --username AWS --password-stdin "${registry}"
  for agent in planning evaluation; do
    docker buildx build --platform linux/arm64 -f "$(agent_dockerfile "${agent}")" \
      -t "${registry}/$(repository_for "${env_name}" "${agent}"):${tag}" --push .
  done
  printf 'local-agents: pushed tag %s. Set these repository variables:\n' "${tag}"
  cmd_digests "${env_name}" "${tag}"
}

cmd_live_eval() {
  need uv
  cd "${REPO_ROOT}"
  require_env HELPER_MEMORY_ID HELPER_GUARDRAIL_ID HELPER_GUARDRAIL_VERSION
  export_credentials
  export AWS_REGION="${REGION}" SIMTJ_ENV_NAME="${SIMTJ_ENV_NAME:-dev}" SIMTJ_LIVE_AGENT_TESTS=1
  # Real Bedrock model and guardrail; tool reads go to the Fixture_Api (SYNTHETIC world).
  # Cases named delegation-* turn the delegation flag on for that case only.
  uv run --frozen python services/agents/planning/evals/helper/record.py --live "$@"
}

main() {
  local cmd="${1:-}"
  [ "$#" -eq 0 ] || shift
  case "${cmd}" in
    check) cmd_check ;;
    offline) cmd_offline ;;
    build) cmd_build "$@" ;;
    run) cmd_run "$@" ;;
    ping) cmd_ping ;;
    invoke-delegation) cmd_invoke_delegation ;;
    push) cmd_push "$@" ;;
    digests) cmd_digests "$@" ;;
    live-eval) cmd_live_eval "$@" ;;
    -h | --help | help | '') usage; [ -n "${cmd}" ] || exit 2 ;;
    *) usage; exit 2 ;;
  esac
}

main "$@"
