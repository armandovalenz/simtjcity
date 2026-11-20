#!/usr/bin/env bash
#
# deploy.sh — the OPERATOR deploy wrapper (requirements 15.4–15.7).
#
# This is the human-at-a-terminal counterpart to the CI deploy workflow
# (.github/workflows/deploy.yml). It mutates a live AWS Environment, so it MUST
# NOT be run unattended: a development agent, a CI job, or any non-interactive
# session is refused by `require_interactive` before a single AWS call is made
# (15.4, 15.5). Development agents write and syntax-check this script; they never
# run it.
#
# The operator path and the CI path must pass IDENTICAL CDK context, or a gate
# could pass in one path while the deploy used different values. To guarantee
# that, this script:
#   - runs the same `scripts/deploy-gates.sh --env <env>` gate CI runs, reading
#     the same environment variables (SUMO_IMAGE_DIGEST, PLANNING_IMAGE_DIGEST,
#     EVALUATION_IMAGE_DIGEST, TILE_API_KEY, WEB_HOSTED_ZONE_ID, SES_MODE,
#     SES_HOSTED_ZONE_ID, SES_REQUIRE_PRODUCTION_ACCESS); and
#   - passes the same `-c` context flags to `pnpm --filter infrastructure diff`
#     and `pnpm --filter infrastructure exec cdk deploy --all` that deploy.yml
#     passes.
#
# Guard / gate / cdk order (15.4–15.7):
#   1. require_interactive   — exit 3 if $CI set or stdin is not a TTY; no AWS
#                              call, runs first.
#   2. require_env "$ENV"    — exit 2 unless env is dev|demo.
#   3. deploy-gates.sh       — exit 2 (bad env) / 5 (missing prerequisite)
#                              propagate; read-only prerequisite gate.
#   4. confirm_env "$ENV"    — exit 4 on typed-name mismatch; prints account +
#                              region and reads the operator's answer.
#   5. cdk diff              — printed for the operator to read.
#   6. cdk deploy --all      — only reached after every guard/gate passed and
#                              the operator confirmed.
#
# A secret value (tileApiKey) is never echoed; this script references no static
# AWS access key.

set -euo pipefail

# Resolve this script's directory so the guard library is sourced by absolute
# path regardless of the caller's working directory.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR

# shellcheck source=scripts/lib/guard.sh
source "${SCRIPT_DIR}/lib/guard.sh"

usage() {
  cat >&2 <<'EOF'
usage: deploy.sh --env <dev|demo> [--region <aws-region>]

Operator deploy wrapper. Reads deploy context from environment variables
(matching scripts/deploy-gates.sh and .github/workflows/deploy.yml):

  AWS_REGION                     target region (or pass --region)
  TILE_API_KEY                   licensed tile key (secret; never printed)
  WEB_HOSTED_ZONE_ID             Route 53 zone id for the web domain
  SUMO_IMAGE_DIGEST              SUMO runner image digest
  PLANNING_IMAGE_DIGEST          planning agent image digest
  EVALUATION_IMAGE_DIGEST        evaluation agent image digest
  SES_MODE                       SES identity mode (DOMAIN_CREATE triggers DKIM)
  SES_HOSTED_ZONE_ID             Route 53 zone id for SES DKIM
  SES_REQUIRE_PRODUCTION_ACCESS  "true"/"false"

Must be run interactively from a TTY; it refuses to run under CI or an agent.
EOF
}

# --- Parse arguments ----------------------------------------------------------
ENV_NAME=""
REGION_FLAG=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --env)
      if [ "$#" -lt 2 ]; then
        usage
        exit 2
      fi
      ENV_NAME="$2"
      shift 2
      ;;
    --env=*)
      ENV_NAME="${1#--env=}"
      shift
      ;;
    --region)
      if [ "$#" -lt 2 ]; then
        usage
        exit 2
      fi
      REGION_FLAG="$2"
      shift 2
      ;;
    --region=*)
      REGION_FLAG="${1#--region=}"
      shift
      ;;
    -h | --help)
      usage
      exit 2
      ;;
    *)
      printf 'deploy: unexpected argument %q\n' "$1" >&2
      usage
      exit 2
      ;;
  esac
done

# --- Guard order (15.4–15.7) --------------------------------------------------

# 1. Refuse to run unattended BEFORE any AWS call or credential resolution.
require_interactive

# 2. Validate the target Environment (exit 2 on anything but dev|demo).
require_env "${ENV_NAME}"

# Resolve the region the deploy will use: an explicit --region wins, then
# AWS_REGION, then AWS_DEFAULT_REGION. Required, because it is passed as
# `-c region=` to cdk and the CI path always sets AWS_REGION.
REGION="${REGION_FLAG:-${AWS_REGION:-${AWS_DEFAULT_REGION:-}}}"
if [ -z "${REGION}" ]; then
  printf 'deploy: no region resolved (pass --region or export AWS_REGION).\n' >&2
  exit 2
fi
readonly ENV_NAME REGION
# Ensure the resolved region is visible to the deploy-gates SES check and to cdk.
export AWS_REGION="${REGION}"

# 3. Run the shared deploy-time gates. Exit codes 2 (bad env) and 5 (missing
#    prerequisite) propagate unchanged because the call is not guarded by `||`.
"${SCRIPT_DIR}/deploy-gates.sh" --env "${ENV_NAME}"

# 4. Final typed-name confirmation (prints account id + region, reads the
#    operator's answer, exits 4 on mismatch).
confirm_env "${ENV_NAME}"

# --- CDK context flags (identical set to .github/workflows/deploy.yml) --------
# These mirror the workflow exactly so the operator path and CI path deploy with
# the same context. Values come from the same environment variables the gate
# read above; the tileApiKey value is passed to cdk but never echoed by this
# script.
cdk_context=(
  -c "env=${ENV_NAME}"
  -c "region=${REGION}"
  -c "requireBuiltCode=true"
  -c "tileApiKey=${TILE_API_KEY:-}"
  -c "webHostedZoneId=${WEB_HOSTED_ZONE_ID:-}"
  -c "sumoImageDigest=${SUMO_IMAGE_DIGEST:-}"
  -c "planningImageDigest=${PLANNING_IMAGE_DIGEST:-}"
  -c "evaluationImageDigest=${EVALUATION_IMAGE_DIGEST:-}"
  -c "sesHostedZoneId=${SES_HOSTED_ZONE_ID:-}"
)

# 5. Print the diff for the operator to read BEFORE deploying.
printf '\ndeploy: cdk diff for env=%s region=%s\n\n' "${ENV_NAME}" "${REGION}" >&2
pnpm --filter infrastructure diff "${cdk_context[@]}"

# 6. Deploy. Only reached once every guard and gate passed and the operator
#    confirmed the Environment by name.
printf '\ndeploy: cdk deploy --all for env=%s region=%s\n\n' "${ENV_NAME}" "${REGION}" >&2
pnpm --filter infrastructure exec cdk deploy --all --require-approval never "${cdk_context[@]}"
