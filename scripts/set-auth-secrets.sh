#!/usr/bin/env bash
#
# set-auth-secrets.sh — write the E2E_Users_Secret (OPERATOR script, dev-only).
#
# Requirements 14.34, 14.35, 14.39, 14.40, 14.42. This is the ONLY writer of the
# E2E_Users_Secret `/simtj/dev/auth/e2e-users` (auth-stack.ts
# `E2E_USERS_SECRET_NAME`). The secret is dev-only (14.36) and read by NO IAM
# role (14.42) — only this script and create-e2e-users.sh, both run by a human at
# a terminal, ever touch it.
#
# This is a human-at-a-terminal operator script. It MUST NOT be run unattended: a
# development agent, a CI job or any non-interactive session is refused by
# `require_interactive` before a single AWS call. Development agents write and
# syntax-check this script; they never run it.
#
# SECRET HANDLING — the whole point of this script:
#   - The secret value is NEVER accepted as a command-line argument: argv is
#     visible in `ps`/process listings, so a secret there would leak. It is read
#     either silently from the terminal (`read -rs`, no echo) or from a file
#     named with `--file <path>`.
#   - The value is written to Secrets Manager via `--secret-string file:///dev/stdin`,
#     i.e. piped on stdin, so the secret never appears in argv of the `aws`
#     process either.
#   - The value is NEVER echoed. Only a success confirmation (no secret) is
#     printed. Diagnostics go to stderr.
#
# Usage:
#   set-auth-secrets.sh dev                 # prompts, reads the JSON silently
#   set-auth-secrets.sh dev --file <path>   # reads the JSON from a file
#
# The expected secret value is the E2E users JSON document consumed by
# create-e2e-users.sh: { "users": [ { "username", "password", "group" } ] }.

set -euo pipefail

# Resolve this script's directory so the guard library is sourced by absolute
# path regardless of the caller's working directory.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR

# shellcheck source=scripts/lib/guard.sh
source "${SCRIPT_DIR}/lib/guard.sh"

# The E2E_Users_Secret name, dev-only (auth-stack.ts E2E_USERS_SECRET_NAME,
# 14.36). Hardcoding the dev-only name here is correct: this script only ever
# targets dev, which require_env --dev-only enforces below.
readonly SECRET_ID='/simtj/dev/auth/e2e-users'

usage() {
  cat >&2 <<'EOF'
usage: set-auth-secrets.sh dev [--file <path>]

Write the dev E2E_Users_Secret (/simtj/dev/auth/e2e-users). Dev-only.

  dev              the target Environment (only 'dev' is accepted)
  --file <path>    read the secret JSON from <path> instead of prompting

Without --file, the JSON is read silently from the terminal (not echoed). The
secret value is never accepted on the command line and never printed. Must be
run interactively from a TTY; it refuses to run under CI or an agent.
EOF
}

# --- Parse arguments ----------------------------------------------------------
ENV_NAME=""
SECRET_FILE=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --file)
      if [ "$#" -lt 2 ]; then
        usage
        exit 2
      fi
      SECRET_FILE="$2"
      shift 2
      ;;
    --file=*)
      SECRET_FILE="${1#--file=}"
      shift
      ;;
    -h | --help)
      usage
      exit 2
      ;;
    --*)
      printf 'set-auth-secrets: unexpected option %q\n' "$1" >&2
      usage
      exit 2
      ;;
    *)
      if [ -z "${ENV_NAME}" ]; then
        ENV_NAME="$1"
        shift
      else
        printf 'set-auth-secrets: unexpected argument %q\n' "$1" >&2
        usage
        exit 2
      fi
      ;;
  esac
done
readonly ENV_NAME SECRET_FILE

# --- Guards (14.35, 14.40) ----------------------------------------------------

# 1. Refuse to run unattended BEFORE any AWS call or credential resolution.
require_interactive

# 2. Dev-only: exit 2 on anything but 'dev' (14.35, 14.40).
require_env "${ENV_NAME}" --dev-only

# --- Read the secret value (never from argv) ----------------------------------
#
# `secret` holds the value only in memory for the life of this process; it is
# never echoed and never passed on a command line.
secret=""
if [ -n "${SECRET_FILE}" ]; then
  if [ ! -r "${SECRET_FILE}" ]; then
    printf 'set-auth-secrets: cannot read --file %q\n' "${SECRET_FILE}" >&2
    exit 2
  fi
  # Read the whole file verbatim, preserving its exact bytes.
  secret="$(cat -- "${SECRET_FILE}")"
else
  printf 'Paste the E2E users secret JSON, then press Enter (input is hidden): ' >&2
  # `read -rs`: raw (no backslash processing), silent (no echo to the terminal).
  IFS= read -rs secret </dev/tty || true
  printf '\n' >&2
fi

if [ -z "${secret}" ]; then
  printf 'set-auth-secrets: refusing to write an empty secret.\n' >&2
  exit 2
fi

# --- Write the secret via stdin (never on argv) -------------------------------
#
# `--secret-string file:///dev/stdin` makes the AWS CLI read the value from this
# process's stdin, so the secret appears in NEITHER this script's argv NOR the
# aws process's argv. The value is fed in by a here-string on stdin. No secret is
# printed by this block.
printf '%s' "${secret}" \
  | aws secretsmanager put-secret-value \
    --secret-id "${SECRET_ID}" \
    --secret-string file:///dev/stdin \
    >/dev/null

# Drop the value from memory as soon as it is written.
secret=""
unset secret

printf 'set-auth-secrets: wrote %s (Environment: %s).\n' "${SECRET_ID}" "${ENV_NAME}" >&2
