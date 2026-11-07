#!/usr/bin/env bash
#
# revoke-user-sessions.sh — globally sign a Cognito user out (OPERATOR script, P1).
#
# Requirement 14.40 (and the P1 session-revocation operation). Calls
# `AdminUserGlobalSignOut`, which invalidates all of a user's refresh tokens and
# active sessions in the resolved `simtj-<env>-users` pool, forcing re-auth. This
# script holds and prints no secret.
#
# This is a human-at-a-terminal operator script. It MUST NOT be run unattended: a
# development agent, a CI job or any non-interactive session is refused by
# `require_interactive` before a single AWS call. Development agents write and
# syntax-check this script; they never run it.
#
# Unlike set-auth-secrets.sh and create-e2e-users.sh, this is NOT dev-only: a user
# may need to be signed out in either dev or demo, so it accepts both
# Environments via `require_env` without `--dev-only`.
#
# Usage:
#   revoke-user-sessions.sh <dev|demo> <username>

set -euo pipefail

# Resolve this script's directory so the guard library is sourced by absolute
# path regardless of the caller's working directory.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR

# shellcheck source=scripts/lib/guard.sh
source "${SCRIPT_DIR}/lib/guard.sh"

usage() {
  cat >&2 <<'EOF'
usage: revoke-user-sessions.sh <dev|demo> <username>

Globally sign a Cognito user out of the simtj-<env>-users pool
(AdminUserGlobalSignOut), invalidating all their sessions and refresh tokens.

  <dev|demo>   the target Environment
  <username>   the Cognito username to sign out

Must be run interactively from a TTY; it refuses to run under CI or an agent.
EOF
}

# --- Parse arguments ----------------------------------------------------------
ENV_NAME=""
USERNAME=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -h | --help)
      usage
      exit 2
      ;;
    --*)
      printf 'revoke-user-sessions: unexpected option %q\n' "$1" >&2
      usage
      exit 2
      ;;
    *)
      if [ -z "${ENV_NAME}" ]; then
        ENV_NAME="$1"
      elif [ -z "${USERNAME}" ]; then
        USERNAME="$1"
      else
        printf 'revoke-user-sessions: unexpected argument %q\n' "$1" >&2
        usage
        exit 2
      fi
      shift
      ;;
  esac
done
readonly ENV_NAME USERNAME

# --- Guards -------------------------------------------------------------------

# 1. Refuse to run unattended BEFORE any AWS call.
require_interactive

# 2. Validate the Environment (dev|demo). Not dev-only.
require_env "${ENV_NAME}"

if [ -z "${USERNAME}" ]; then
  printf 'revoke-user-sessions: missing <username> argument.\n' >&2
  usage
  exit 2
fi

# --- Resolve the user pool id by NAME (never hardcoded) -----------------------
USER_POOL_NAME="simtj-${ENV_NAME}-users"
readonly USER_POOL_NAME
USER_POOL_ID="$(
  aws cognito-idp list-user-pools \
    --max-results 60 \
    --query "UserPools[?Name=='${USER_POOL_NAME}'].Id | [0]" \
    --output text
)"
if [ -z "${USER_POOL_ID}" ] || [ "${USER_POOL_ID}" = "None" ]; then
  printf 'revoke-user-sessions: could not resolve a user pool named %q.\n' "${USER_POOL_NAME}" >&2
  exit 1
fi
readonly USER_POOL_ID

# --- Globally sign the user out -----------------------------------------------
aws cognito-idp admin-user-global-sign-out \
  --user-pool-id "${USER_POOL_ID}" \
  --username "${USERNAME}" \
  >/dev/null

printf 'revoke-user-sessions: signed out %q (Environment: %s).\n' "${USERNAME}" "${ENV_NAME}" >&2
