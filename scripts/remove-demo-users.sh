#!/usr/bin/env bash
#
# remove-demo-users.sh — remove the dev demo users (OPERATOR script, dev-only).
# ADR-016, amended by ADR-018. For each user in DEMO_USERS
# (scripts/lib/demo-users.sh), including the Scenario Admin demo user: check it
# is only in its configured group, sign out all sessions, remove the project
# membership through the Members API, then AdminDeleteUser. Optionally deletes
# the credentials secret (asks first). Safe to re-run: absent users are skipped.
#
# Required environment: SIMTJ_API_BASE_URL, SIMTJ_ADMIN_ACCESS_TOKEN.
# Optional: SIMTJ_DEMO_PROJECT_ID (default prj-01m864vk8759tdznerd17vxw9z).
#
# Usage:
#   remove-demo-users.sh dev
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
# shellcheck disable=SC2034 # read by lib/demo-users.sh
DEMO_PROG='remove-demo-users'
# shellcheck source=scripts/lib/guard.sh
source "${SCRIPT_DIR}/lib/guard.sh"
# shellcheck source=scripts/lib/demo-users.sh
source "${SCRIPT_DIR}/lib/demo-users.sh"

usage() {
  cat >&2 <<'EOF'
usage: remove-demo-users.sh dev
Sign out, remove from the demo project, and delete every dev demo user. Asks
before deleting the /simtj/dev/auth/demo-users secret. Dev-only, interactive
TTY only. Needs SIMTJ_API_BASE_URL and SIMTJ_ADMIN_ACCESS_TOKEN.
EOF
}

ENV_NAME=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -h | --help)
      usage
      exit 2
      ;;
    --*)
      printf 'remove-demo-users: unexpected option %q\n' "$1" >&2
      usage
      exit 2
      ;;
    *)
      if [ -z "${ENV_NAME}" ]; then
        ENV_NAME="$1"
        shift
      else
        printf 'remove-demo-users: unexpected argument %q\n' "$1" >&2
        usage
        exit 2
      fi
      ;;
  esac
done
readonly ENV_NAME

require_interactive
require_env "${ENV_NAME}" --dev-only
demo_validate_config
demo_require_api_env
PROJECT_ID="${SIMTJ_DEMO_PROJECT_ID:-${DEMO_DEFAULT_PROJECT_ID}}"
readonly PROJECT_ID
USER_POOL_ID="$(demo_resolve_pool)"
readonly USER_POOL_ID

for entry in "${DEMO_USERS[@]}"; do
  username="${entry%:*}"
  group="${entry##*:}"
  sub="$(demo_user_sub "${USER_POOL_ID}" "${username}")"
  if [ -z "${sub}" ] || [ "${sub}" = "None" ]; then
    demo_err "${username} not found; skipping."
    continue
  fi
  # Never delete a user that is not a demo-role user (e.g. a name collision).
  demo_check_groups "${USER_POOL_ID}" "${username}" "${group}"
  aws cognito-idp admin-user-global-sign-out \
    --user-pool-id "${USER_POOL_ID}" --username "${username}" >/dev/null
  # Membership first: once the Cognito user is gone the sub is hard to find.
  demo_member_call DELETE "${PROJECT_ID}" "${sub}" 204
  aws cognito-idp admin-delete-user \
    --user-pool-id "${USER_POOL_ID}" --username "${username}" >/dev/null
  demo_err "removed ${username}."
done

printf 'Delete secret %s too? Type "delete" to confirm, anything else keeps it: ' \
  "${DEMO_SECRET_ID}" >&2
reply=""
read -r reply || true
if [ "${reply}" = "delete" ]; then
  aws secretsmanager delete-secret --secret-id "${DEMO_SECRET_ID}" \
    --force-delete-without-recovery >/dev/null
  demo_err "deleted secret ${DEMO_SECRET_ID}."
else
  demo_err "kept secret ${DEMO_SECRET_ID}."
fi
printf 'remove-demo-users: done (Environment: dev).\n' >&2
