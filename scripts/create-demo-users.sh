#!/usr/bin/env bash
#
# create-demo-users.sh — create the dev demo users (OPERATOR script, dev-only).
# ADR-016 (exception to D-03), amended by ADR-018; see docs/runbooks/demo-users.md.
#
# Creates every password-capable user in DEMO_USERS (scripts/lib/demo-users.sh),
# one per role (simtj-scenario-runner, simtj-player, simtj-scenario-admin), with
# non-deliverable placeholder emails in the simtj-dev-users pool, and makes each
# a member of the demo project through the Members API
# (PUT /projects/{projectId}/members/{userSub}) with an Admin access token.
# DynamoDB is never written directly. No simtj-admin user is ever created, and
# simtj-scenario-admin is given only to the user configured for it.
#
# Idempotent: an existing user keeps its password (use
# rotate-demo-user-passwords.sh) and is only re-checked, grouped and re-added.
# Credentials live in the Secrets Manager secret /simtj/dev/auth/demo-users. When
# the secret is absent it is created with generated passwords. When it exists but
# has no entry for a DEMO_USERS user (for example a user added to the list
# later), a password is generated for that user only and merged into the secret
# (put-secret-value); existing entries keep their passwords. A user that exists
# in Cognito but has no secret entry is refused, because its password is
# unknown. Passwords are never printed. The one unavoidable exposure is
# admin-set-user-password, whose value goes into the aws process argv for that
# single call (same as create-e2e-users.sh).
#
# Human-at-a-terminal only: refused under CI or any non-TTY session. Development
# agents write and syntax-check this script; they never run it against AWS.
#
# Required environment (Members API):
#   SIMTJ_API_BASE_URL         dev API base URL (https://...)
#   SIMTJ_ADMIN_ACCESS_TOKEN   an Admin's access token (not printed)
# Optional:
#   SIMTJ_DEMO_PROJECT_ID      default prj-01m864vk8759tdznerd17vxw9z
#
# Usage:
#   create-demo-users.sh dev
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
# shellcheck disable=SC2034 # read by lib/demo-users.sh
DEMO_PROG='create-demo-users'
# shellcheck source=scripts/lib/guard.sh
source "${SCRIPT_DIR}/lib/guard.sh"
# shellcheck source=scripts/lib/demo-users.sh
source "${SCRIPT_DIR}/lib/demo-users.sh"

usage() {
  cat >&2 <<'EOF'
usage: create-demo-users.sh dev
Create the dev demo users (Scenario Runner, 3D Player and Scenario Admin), add
them to the demo project, and keep their credentials in
/simtj/dev/auth/demo-users. Adds a missing user to an existing secret without
changing the other passwords. Dev-only.
Needs SIMTJ_API_BASE_URL and SIMTJ_ADMIN_ACCESS_TOKEN in the environment.
Interactive TTY only; refuses CI and agents. No password is printed.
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
      printf 'create-demo-users: unexpected option %q\n' "$1" >&2
      usage
      exit 2
      ;;
    *)
      if [ -z "${ENV_NAME}" ]; then
        ENV_NAME="$1"
        shift
      else
        printf 'create-demo-users: unexpected argument %q\n' "$1" >&2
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
case "${PROJECT_ID}" in
  prj-*) ;;
  *)
    demo_err "SIMTJ_DEMO_PROJECT_ID must start with prj-."
    exit 2
    ;;
esac

USER_POOL_ID="$(demo_resolve_pool)"
readonly USER_POOL_ID

# --- Secret: read, then create it or add the missing users ------------------
secret_json="$(demo_secret_get_json)"
secret_exists=1
if [ -z "${secret_json}" ] || [ "${secret_json}" = "None" ]; then
  secret_exists=0
  secret_json=""
fi

# Classify every user before anything is written.
missing=()
for entry in "${DEMO_USERS[@]}"; do
  username="${entry%:*}"
  if ! status="$(demo_secret_user_status "${secret_json}" "${username}")"; then
    demo_err "secret ${DEMO_SECRET_ID} is not a JSON object with a users list; fix or delete the secret."
    exit 1
  fi
  case "${status}" in
    ok) ;;
    missing) missing+=("${entry}") ;;
    *)
      demo_err "secret has no valid password for ${username}; fix or delete the secret."
      exit 1
      ;;
  esac
done

if [ "${#missing[@]}" -gt 0 ]; then
  # A Cognito user with no secret entry has a password nobody can read; refuse
  # rather than overwrite it silently.
  for entry in "${missing[@]}"; do
    username="${entry%:*}"
    sub="$(demo_user_sub "${USER_POOL_ID}" "${username}")"
    if [ -n "${sub}" ] && [ "${sub}" != "None" ]; then
      demo_err "${username} exists in Cognito but has no entry in ${DEMO_SECRET_ID}; refusing to replace its unknown password."
      if [ "${secret_exists}" -eq 1 ]; then
        demo_err "fix: run rotate-demo-user-passwords.sh dev (resets every demo password) or remove-demo-users.sh dev, then re-run."
      else
        demo_err "fix: run remove-demo-users.sh dev, then re-run."
      fi
      exit 1
    fi
  done

  # The secret value goes in on stdin (file:///dev/stdin), never on argv. It is
  # built first so a failed build writes nothing.
  if [ "${secret_exists}" -eq 0 ]; then
    new_json="$(demo_secret_json_new)"
    printf '%s' "${new_json}" |
      aws secretsmanager create-secret \
        --name "${DEMO_SECRET_ID}" \
        --description 'Dev demo-user credentials (ADR-016, ADR-018). Placeholder emails; no real mailbox.' \
        --secret-string file:///dev/stdin >/dev/null
    demo_err "created secret ${DEMO_SECRET_ID}."
  else
    if ! new_json="$(demo_secret_json_merge "${secret_json}" "${missing[@]}")" || [ -z "${new_json}" ]; then
      demo_err "could not merge the new users into ${DEMO_SECRET_ID}; nothing was written."
      exit 1
    fi
    printf '%s' "${new_json}" |
      aws secretsmanager put-secret-value \
        --secret-id "${DEMO_SECRET_ID}" --secret-string file:///dev/stdin >/dev/null
    for entry in "${missing[@]}"; do
      demo_err "added ${entry%:*} to secret ${DEMO_SECRET_ID}; other passwords unchanged."
    done
  fi
  new_json=""
  secret_json="$(demo_secret_get_json)"
fi

# --- Per-user ------------------------------------------------------------------
summary=()
for entry in "${DEMO_USERS[@]}"; do
  username="${entry%:*}"
  group="${entry##*:}"

  if ! password="$(demo_secret_password "${secret_json}" "${username}")"; then
    demo_err "secret has no valid password for ${username}; fix or delete the secret."
    exit 1
  fi

  sub="$(demo_user_sub "${USER_POOL_ID}" "${username}")"
  if [ -z "${sub}" ] || [ "${sub}" = "None" ]; then
    aws cognito-idp admin-create-user \
      --user-pool-id "${USER_POOL_ID}" \
      --username "${username}" \
      --user-attributes "Name=email,Value=${username}" 'Name=email_verified,Value=true' \
      --message-action SUPPRESS >/dev/null
    demo_set_password "${USER_POOL_ID}" "${username}" "${password}"
    sub="$(demo_user_sub "${USER_POOL_ID}" "${username}")"
    demo_err "created ${username}."
  else
    demo_err "${username} already exists; password left unchanged."
  fi
  password=""

  demo_check_groups "${USER_POOL_ID}" "${username}" "${group}"
  aws cognito-idp admin-add-user-to-group \
    --user-pool-id "${USER_POOL_ID}" --username "${username}" --group-name "${group}" >/dev/null

  demo_member_call PUT "${PROJECT_ID}" "${sub}" 200 201
  summary+=("${username} (${group})")
done
secret_json=""
unset secret_json

printf 'create-demo-users: done (Environment: dev, project: %s).\n' "${PROJECT_ID}" >&2
printf '  user: %s\n' "${summary[@]}" >&2
printf 'Read the passwords yourself with:\n  aws secretsmanager get-secret-value --secret-id %s --query SecretString --output text\n' \
  "${DEMO_SECRET_ID}" >&2
