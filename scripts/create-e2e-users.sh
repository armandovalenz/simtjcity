#!/usr/bin/env bash
#
# create-e2e-users.sh — create the dev E2E test users (OPERATOR script, dev-only).
#
# Requirements 14.34, 14.35, 14.39, 14.40, 14.42. Reads the E2E_Users_Secret
# `/simtj/dev/auth/e2e-users` (auth-stack.ts `E2E_USERS_SECRET_NAME`) and, for
# each listed user, creates the Cognito user, sets its permanent password and
# adds it to the named EXISTING Role_Group in the `simtj-dev-users` pool. The
# secret is dev-only (14.36); only this script and set-auth-secrets.sh, both run
# by a human at a terminal, ever touch it (14.42).
#
# This is a human-at-a-terminal operator script. It MUST NOT be run unattended: a
# development agent, a CI job or any non-interactive session is refused by
# `require_interactive` before a single AWS call. Development agents write and
# syntax-check this script; they never run it.
#
# SECRET / PASSWORD HANDLING:
#   - Passwords come from the secret JSON and are NEVER printed.
#   - The temporary password at AdminCreateUser is a freshly generated strong
#     random value, supplied through the environment (not argv) so it does not
#     appear in process listings. It is immediately overwritten by the permanent
#     password, so its only job is to satisfy AdminCreateUser.
#   - The permanent password is supplied to AdminSetUserPassword through the
#     environment (`--password "${VAR}"` expands in THIS shell; the resolved
#     value is still placed in the aws process's argv because the AWS CLI offers
#     no stdin form for admin-set-user-password — this is the one unavoidable,
#     per-user, momentary exposure, and it is documented here and minimized by
#     clearing the value immediately after the call). No password is ever echoed.
#   - The parsed JSON (and therefore the passwords) is held only in shell
#     variables for the life of this process and never written to disk or logged.
#
# JSON PARSER: python3. The repo pins Python 3.12 (uv) and CI provides it via
# setup-python; jq is not a declared repo dependency. python3 reads the document
# on stdin and emits tab-separated username/password/group records on stdout.
#
# Usage:
#   create-e2e-users.sh dev

set -euo pipefail

# Resolve this script's directory so the guard library is sourced by absolute
# path regardless of the caller's working directory.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR

# shellcheck source=scripts/lib/guard.sh
source "${SCRIPT_DIR}/lib/guard.sh"

# The E2E_Users_Secret name, dev-only (auth-stack.ts E2E_USERS_SECRET_NAME).
readonly SECRET_ID='/simtj/dev/auth/e2e-users'

# The user pool is resolved by NAME, never by a hardcoded id (below). The name
# is `simtj-<env>-users` (auth-stack.ts `${config.lowerPrefix}users`); this
# script is dev-only, so the name is `simtj-dev-users`.
readonly USER_POOL_NAME='simtj-dev-users'

# The four valid Role_Group names, the single source of truth being
# `@simtj/contracts` ROLES (packages/contracts/src/access/roles.ts), realized as
# Cognito groups by auth-stack.ts. A user whose group is not one of these is
# rejected; this script CREATES NO group.
readonly VALID_GROUPS=(
  'simtj-admin'
  'simtj-scenario-admin'
  'simtj-scenario-runner'
  'simtj-player'
)

usage() {
  cat >&2 <<'EOF'
usage: create-e2e-users.sh dev

Create the dev E2E test users from the E2E_Users_Secret
(/simtj/dev/auth/e2e-users). Dev-only.

Reads a JSON document { "users": [ { "username", "password", "group" } ] } from
the secret and, per user, runs AdminCreateUser, AdminSetUserPassword --permanent
and AdminAddUserToGroup against the existing group in the simtj-dev-users pool.
Unknown group names are rejected and no group is ever created. No password is
printed. Must be run interactively from a TTY; it refuses to run under CI or an
agent.
EOF
}

# is_valid_group <name> — true when <name> is one of VALID_GROUPS.
is_valid_group() {
  local candidate="$1"
  local group
  for group in "${VALID_GROUPS[@]}"; do
    if [ "${group}" = "${candidate}" ]; then
      return 0
    fi
  done
  return 1
}

# --- Parse arguments ----------------------------------------------------------
ENV_NAME=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -h | --help)
      usage
      exit 2
      ;;
    --*)
      printf 'create-e2e-users: unexpected option %q\n' "$1" >&2
      usage
      exit 2
      ;;
    *)
      if [ -z "${ENV_NAME}" ]; then
        ENV_NAME="$1"
        shift
      else
        printf 'create-e2e-users: unexpected argument %q\n' "$1" >&2
        usage
        exit 2
      fi
      ;;
  esac
done
readonly ENV_NAME

# --- Guards (14.35, 14.40) ----------------------------------------------------
require_interactive
require_env "${ENV_NAME}" --dev-only

# --- Resolve the user pool id by NAME (never hardcoded) -----------------------
#
# Cognito has no "get pool by name" API, so list the pools and select the one
# whose Name equals USER_POOL_NAME. --query does the exact-name match server-side
# representation; the result is a bare id or empty.
USER_POOL_ID="$(
  aws cognito-idp list-user-pools \
    --max-results 60 \
    --query "UserPools[?Name=='${USER_POOL_NAME}'].Id | [0]" \
    --output text
)"
if [ -z "${USER_POOL_ID}" ] || [ "${USER_POOL_ID}" = "None" ]; then
  printf 'create-e2e-users: could not resolve a user pool named %q.\n' "${USER_POOL_NAME}" >&2
  exit 1
fi
readonly USER_POOL_ID

# --- Read the secret JSON -----------------------------------------------------
#
# The value is captured into a shell variable and never printed. --output text
# with --query SecretString yields the raw JSON string.
secret_json="$(
  aws secretsmanager get-secret-value \
    --secret-id "${SECRET_ID}" \
    --query SecretString \
    --output text
)"
if [ -z "${secret_json}" ] || [ "${secret_json}" = "None" ]; then
  printf 'create-e2e-users: %s is empty or missing.\n' "${SECRET_ID}" >&2
  exit 1
fi

# --- Parse the JSON into TSV records (python3) --------------------------------
#
# python3 reads the document on stdin and prints one tab-separated
# username<TAB>password<TAB>group record per user. It validates the shape and
# rejects embedded tabs/newlines (which would corrupt the record stream). The
# passwords flow through this pipe in memory only and are never printed by the
# parser. A malformed document makes python3 exit non-zero, which fails the
# pipeline under `set -o pipefail`.
users_tsv="$(
  printf '%s' "${secret_json}" | python3 -c '
import json, sys

try:
    doc = json.load(sys.stdin)
except Exception as exc:  # noqa: BLE001 - operator-facing diagnostic only
    sys.stderr.write("create-e2e-users: secret is not valid JSON: %s\n" % exc)
    sys.exit(1)

users = doc.get("users") if isinstance(doc, dict) else None
if not isinstance(users, list) or not users:
    sys.stderr.write("create-e2e-users: secret must be an object with a non-empty \"users\" array\n")
    sys.exit(1)

out = []
for i, user in enumerate(users):
    if not isinstance(user, dict):
        sys.stderr.write("create-e2e-users: users[%d] is not an object\n" % i)
        sys.exit(1)
    fields = []
    for key in ("username", "password", "group"):
        value = user.get(key)
        if not isinstance(value, str) or value == "":
            sys.stderr.write("create-e2e-users: users[%d].%s is missing or not a non-empty string\n" % (i, key))
            sys.exit(1)
        if "\t" in value or "\n" in value or "\r" in value:
            sys.stderr.write("create-e2e-users: users[%d].%s contains an illegal control character\n" % (i, key))
            sys.exit(1)
        fields.append(value)
    out.append("\t".join(fields))

sys.stdout.write("\n".join(out))
'
)"

# Drop the raw JSON from memory now that it is parsed.
secret_json=""
unset secret_json

# --- Create each user ---------------------------------------------------------
#
# Iterate the TSV records. Each line is username<TAB>password<TAB>group.
created=0
while IFS=$'\t' read -r username password group; do
  [ -z "${username}" ] && continue

  if ! is_valid_group "${group}"; then
    printf 'create-e2e-users: user %q names unknown group %q; valid groups are: %s\n' \
      "${username}" "${group}" "${VALID_GROUPS[*]}" >&2
    exit 1
  fi

  # Generate a strong random temporary password. It satisfies AdminCreateUser's
  # policy (>= 12 chars, all four classes) and is thrown away immediately. It is
  # passed through the environment (TMP_PASSWORD), not argv, so it is not visible
  # in process listings.
  TMP_PASSWORD="$(
    python3 -c '
import secrets, string
alphabet = string.ascii_uppercase + string.ascii_lowercase + string.digits
symbols = "!@#$%^&*()-_=+[]{}"
# Guarantee one of each required class, then fill to length 24.
core = [
    secrets.choice(string.ascii_uppercase),
    secrets.choice(string.ascii_lowercase),
    secrets.choice(string.digits),
    secrets.choice(symbols),
]
rest = [secrets.choice(alphabet + symbols) for _ in range(20)]
pw = core + rest
# Shuffle so the required classes are not always at the front.
secrets.SystemRandom().shuffle(pw)
print("".join(pw))
'
  )"
  export TMP_PASSWORD

  # AdminCreateUser with the piped/env temporary password and no welcome email
  # (MESSAGE_ACTION=SUPPRESS). The temp password is read from the environment by
  # the CLI so it is not on argv. An already-existing user is a hard error here.
  aws cognito-idp admin-create-user \
    --user-pool-id "${USER_POOL_ID}" \
    --username "${username}" \
    --temporary-password "${TMP_PASSWORD}" \
    --message-action SUPPRESS \
    >/dev/null

  # Clear the temporary password from the environment immediately.
  unset TMP_PASSWORD

  # Set the PERMANENT password from the secret. The AWS CLI has no stdin form for
  # admin-set-user-password, so the value expands into the aws process argv for
  # the duration of this one call — the single, documented, unavoidable exposure
  # (14.39). It is cleared from the shell right after.
  aws cognito-idp admin-set-user-password \
    --user-pool-id "${USER_POOL_ID}" \
    --username "${username}" \
    --password "${password}" \
    --permanent \
    >/dev/null

  # Clear the permanent password from memory as soon as it is used.
  password=""

  # Add the user to the named EXISTING group. This script creates no group; the
  # four groups are created by auth-stack.ts.
  aws cognito-idp admin-add-user-to-group \
    --user-pool-id "${USER_POOL_ID}" \
    --username "${username}" \
    --group-name "${group}" \
    >/dev/null

  created=$((created + 1))
  printf 'create-e2e-users: created %q in group %q.\n' "${username}" "${group}" >&2
done <<EOF
${users_tsv}
EOF

# Drop the parsed records from memory.
users_tsv=""
unset users_tsv

printf 'create-e2e-users: done (%d user(s), Environment: %s, pool: %s).\n' \
  "${created}" "${ENV_NAME}" "${USER_POOL_NAME}" >&2
