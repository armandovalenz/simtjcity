#!/usr/bin/env bash
#
# deploy-gates.sh — deploy-time prerequisite gates (requirements 14.29, 14.55,
# 15.6, 21.18, 21.19).
#
# Both the operator path (`scripts/deploy.sh`) and the CI deploy workflow
# (`.github/workflows/deploy.yml`) run this exact script before any `cdk deploy`,
# so a prerequisite cannot pass in one path and fail in the other (design
# "Deploy-time gates"). The gate is read-only: it never calls `cdk deploy`,
# never mutates anything, and — apart from the single `aws sesv2 get-account`
# read on the demo production-access check — makes no AWS calls.
#
# Every deploy-time value that only exists outside the committed `cdk.json`
# synthesizes as the placeholder `UNSET` (design mechanism 4), and this gate is
# what rejects those placeholders before a real deploy. The script reads those
# values from environment variables the caller exports; it never reads them from
# CDK context directly, so it stays a self-contained bash gate with no Node
# dependency.
#
# Exit codes (design "Deploy-time gates"):
#   0  all gates pass
#   2  bad Environment argument (not dev|demo) or usage error
#   5  a deploy prerequisite is missing/placeholder — the first failing key is
#      named on stderr, and no rejected *value* is ever printed
#
# Codes 3 (not interactive / CI set) and 4 (typed-name mismatch) belong to the
# operator wrapper `scripts/deploy.sh`, not to this shared gate.
#
# Environment variables read (the workflow's env block and scripts/deploy.sh
# must export these to match the `-c` values passed to `cdk deploy`):
#
#   SUMO_IMAGE_DIGEST         sumoImageDigest        container digest or UNSET
#   PLANNING_IMAGE_DIGEST     planningImageDigest    container digest or UNSET
#   EVALUATION_IMAGE_DIGEST   evaluationImageDigest  container digest or UNSET
#   TILE_API_KEY              tileApiKey             licensed tile key (secret)
#   WEB_HOSTED_ZONE_ID        webHostedZoneId        Route 53 zone id or UNSET
#   SES_MODE                  derived SES mode       DOMAIN_CREATE when this env
#                                                    creates the SES identity
#   SES_HOSTED_ZONE_ID        sesHostedZoneId        Route 53 zone id (DKIM),
#                                                    required on DOMAIN_CREATE
#   SES_REQUIRE_PRODUCTION_ACCESS  sesRequireProductionAccess  "true"/"false"
#   STACKS_INPUT              optional; "all" (default) or the space-separated
#                             stack names being deployed. Image digests are
#                             required only for Simulation (SUMO) and Agents.
#
# `UNSET` is the sentinel from `lib/config.ts`; an empty or unset variable is
# treated as missing. A rejected key name reaches stderr; a rejected value never
# does (lib/config.ts ConfigError convention, G-14, IS-15).

set -euo pipefail

readonly UNSET_SENTINEL="UNSET"

usage() {
  printf 'usage: deploy-gates.sh --env <dev|demo>\n' >&2
}

# Name the first failing key on stderr and exit 5 (deploy prerequisite missing).
# Only the KEY name is printed — never the rejected value.
fail_prereq() {
  printf 'deploy-gates: deploy prerequisite missing: %s\n' "$1" >&2
  exit 5
}

# Is the value missing, empty, or the literal UNSET placeholder?
is_missing_or_unset() {
  local value="$1"
  [ -z "${value}" ] || [ "${value}" = "${UNSET_SENTINEL}" ]
}

# --- Parse arguments ----------------------------------------------------------
ENV_NAME=""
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
    -h | --help)
      usage
      exit 2
      ;;
    *)
      usage
      exit 2
      ;;
  esac
done

# Exit 2 on a bad Environment.
if [ "${ENV_NAME}" != "dev" ] && [ "${ENV_NAME}" != "demo" ]; then
  printf 'deploy-gates: invalid environment (expected dev|demo)\n' >&2
  exit 2
fi

# --- Gate order (documented; the FIRST failing key wins) ----------------------

# 1. Container-image digests: required only for the stacks being deployed. The
#    stack list is the same `STACKS_INPUT` the deploy workflow passes to
#    scripts/resolve-stacks.sh ("all"/empty or space-separated full stack names).
#    Simulation needs the SUMO digest; Agents needs the planning and evaluation
#    digests; Images and every other stack need none (IS-6). Checked in the
#    fixed order sumo, planning, evaluation.
case "${ENV_NAME}" in
  dev) stack_prefix="SimTJ-Dev-" ;;
  *) stack_prefix="SimTJ-Demo-" ;;
esac
stacks_input="$(printf '%s' "${STACKS_INPUT:-all}" | tr -s '[:space:]' ' ' | sed -e 's/^ //' -e 's/ $//')"
need_sumo=0
need_agents=0
if [ -z "${stacks_input}" ] || [ "${stacks_input}" = "all" ]; then
  need_sumo=1
  need_agents=1
else
  for stack_name in ${stacks_input}; do
    [ "${stack_name}" = "${stack_prefix}Simulation" ] && need_sumo=1
    [ "${stack_name}" = "${stack_prefix}Agents" ] && need_agents=1
  done
fi
if [ "${need_sumo}" -eq 1 ] && is_missing_or_unset "${SUMO_IMAGE_DIGEST:-}"; then
  fail_prereq "sumoImageDigest"
fi
if [ "${need_agents}" -eq 1 ]; then
  if is_missing_or_unset "${PLANNING_IMAGE_DIGEST:-}"; then
    fail_prereq "planningImageDigest"
  fi
  if is_missing_or_unset "${EVALUATION_IMAGE_DIGEST:-}"; then
    fail_prereq "evaluationImageDigest"
  fi
fi
# 2. tileApiKey: missing, empty, or the UNSET placeholder. The value is a secret
#    and is never printed.
if is_missing_or_unset "${TILE_API_KEY:-}"; then
  fail_prereq "tileApiKey"
fi

# 3. webHostedZoneId: must be a real zone id, not the UNSET placeholder.
if is_missing_or_unset "${WEB_HOSTED_ZONE_ID:-}"; then
  fail_prereq "webHostedZoneId"
fi

# 4. sesHostedZoneId: required only on the domain-create path. When this
#    Environment creates the SES domain identity (SES_MODE=DOMAIN_CREATE), a
#    hosted zone id is needed to plan the DKIM records.
if [ "${SES_MODE:-}" = "DOMAIN_CREATE" ]; then
  if is_missing_or_unset "${SES_HOSTED_ZONE_ID:-}"; then
    fail_prereq "sesHostedZoneId"
  fi
fi

# 5. demo production-access gate (14.29): for demo, when
#    sesRequireProductionAccess is true, the SES account must be out of the
#    sandbox. A single read-only `aws sesv2 get-account` call; the deploy role
#    (SimTJ-Shared-Deploy-demo) carries `ses:GetAccount` for exactly this check.
if [ "${ENV_NAME}" = "demo" ] && [ "${SES_REQUIRE_PRODUCTION_ACCESS:-false}" = "true" ]; then
  command -v aws >/dev/null 2>&1 || fail_prereq "sesProductionAccess"
  production_access="$(
    aws sesv2 get-account --query 'ProductionAccessEnabled' --output text 2>/dev/null || true
  )"
  if [ "${production_access}" != "True" ] && [ "${production_access}" != "true" ]; then
    fail_prereq "sesProductionAccess"
  fi
fi

# All gates passed.
printf 'deploy-gates: all deploy prerequisites satisfied for env=%s\n' "${ENV_NAME}"
exit 0
