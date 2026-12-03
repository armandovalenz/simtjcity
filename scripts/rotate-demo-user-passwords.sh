#!/usr/bin/env bash
#
# rotate-demo-user-passwords.sh — rotate the dev demo-user passwords (OPERATOR
# script, dev-only). ADR-016, amended by ADR-018. Covers every user in
# DEMO_USERS (scripts/lib/demo-users.sh), including the Scenario Admin demo
# user. Checks that each exists and is only in its configured group, generates
# new passwords, writes them to the secret FIRST (Secrets Manager keeps the
# previous version as AWSPREVIOUS), then sets them in Cognito and signs every
# demo user out of all sessions. Passwords are never printed.
#
# Usage:
#   rotate-demo-user-passwords.sh dev
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
# shellcheck disable=SC2034 # read by lib/demo-users.sh
DEMO_PROG='rotate-demo-user-passwords'
# shellcheck source=scripts/lib/guard.sh
source "${SCRIPT_DIR}/lib/guard.sh"
# shellcheck source=scripts/lib/demo-users.sh
source "${SCRIPT_DIR}/lib/demo-users.sh"

usage() {
  cat >&2 <<'EOF'
usage: rotate-demo-user-passwords.sh dev
Rotate the passwords of every dev demo user in /simtj/dev/auth/demo-users and
Cognito, then sign them all out everywhere. Dev-only, interactive TTY only.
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
      printf 'rotate-demo-user-passwords: unexpected option %q\n' "$1" >&2
      usage
      exit 2
      ;;
    *)
      if [ -z "${ENV_NAME}" ]; then
        ENV_NAME="$1"
        shift
      else
        printf 'rotate-demo-user-passwords: unexpected argument %q\n' "$1" >&2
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
USER_POOL_ID="$(demo_resolve_pool)"
readonly USER_POOL_ID

# Every demo user must exist before anything changes.
for entry in "${DEMO_USERS[@]}"; do
  username="${entry%:*}"
  sub="$(demo_user_sub "${USER_POOL_ID}" "${username}")"
  if [ -z "${sub}" ] || [ "${sub}" = "None" ]; then
    demo_err "${username} does not exist; run create-demo-users.sh first."
    exit 1
  fi
  demo_check_groups "${USER_POOL_ID}" "${username}" "${entry##*:}"
done

new_json="$(demo_secret_json_new)"
# Secret first, value on stdin so it is not on argv.
printf '%s' "${new_json}" |
  aws secretsmanager put-secret-value \
    --secret-id "${DEMO_SECRET_ID}" --secret-string file:///dev/stdin >/dev/null

for entry in "${DEMO_USERS[@]}"; do
  username="${entry%:*}"
  password="$(demo_secret_password "${new_json}" "${username}")"
  demo_set_password "${USER_POOL_ID}" "${username}" "${password}"
  password=""
  aws cognito-idp admin-user-global-sign-out \
    --user-pool-id "${USER_POOL_ID}" --username "${username}" >/dev/null
  demo_err "rotated ${username} and revoked its sessions."
done
new_json=""
unset new_json
printf 'Read the new passwords with:\n  aws secretsmanager get-secret-value --secret-id %s --query SecretString --output text\n' \
  "${DEMO_SECRET_ID}" >&2
