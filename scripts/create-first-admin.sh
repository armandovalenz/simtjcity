#!/usr/bin/env bash
#
# create-first-admin.sh — the OPERATOR "create the first admin user" script
# (requirements 14.31, 14.32, 14.56).
#
# Admin-created users only, no self sign-up (D-03). A brand-new Environment has a
# Cognito user pool with no users and an empty `simtj-admin` Role_Group, so there
# is a bootstrap problem: someone with AWS credentials has to create the very
# first administrator out-of-band. This script is that bootstrap. It:
#
#   1. refuses to run unattended (`require_interactive`, exit 3) — like every
#      operator script, a development agent or CI job must never run it (15.4,
#      15.5). Agents WRITE and syntax-check this file; they never execute it.
#   2. validates the target Environment (`require_env`, exit 2).
#   3. validates the email against the EXACT lowercase contracts `Email` pattern
#      (see EMAIL_PATTERN below). The email comes ONLY from the positional
#      argument — never a default, prompt, file, environment variable or CDK
#      context read, and there is no email literal anywhere in this source.
#   4. resolves the user pool id for the Environment by NAME (`simtj-<env>-users`
#      from auth-stack.ts) via `aws cognito-idp list-user-pools` — no pool id is
#      hardcoded.
#   5. requires the user to NOT already exist: `admin-get-user` must fail with
#      `UserNotFoundException`. If the user exists, it exits non-zero and makes
#      no change.
#   6. creates the user passwordless (`admin-create-user` with
#      `--message-action SUPPRESS`, `email` and `email_verified=true`, NO
#      password — A-26 / D-03 email OTP).
#   7. adds the user to the `simtj-admin` Role_Group
#      (`admin-add-user-to-group`).
#   8. prints the created user's `sub` and the Environment. No secret is printed.
#
# Guard / precondition / mutation order (14.31, 14.32):
#   require_interactive → require_env → email validation → resolve pool id →
#   admin-get-user precondition (must be UserNotFoundException) →
#   admin-create-user → admin-add-user-to-group → print sub + env.

set -euo pipefail

# Resolve this script's directory so the guard library is sourced by absolute
# path regardless of the caller's working directory.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR

# shellcheck source=scripts/lib/guard.sh
source "${SCRIPT_DIR}/lib/guard.sh"

# EMAIL_PATTERN — the lowercase contracts `Email` pattern, reproduced verbatim as
# a bash ERE.
#
# Source of truth: packages/contracts/src/primitives/email.ts `EMAIL_PATTERN`,
# built from these two fragments (copied exactly from that file):
#
#   EMAIL_LOCAL_CHAR   = "[a-z0-9!#$%&'*+/=?^_`{|}~-]"
#   EMAIL_DOMAIN_LABEL = "[a-z0-9]([a-z0-9-]*[a-z0-9])?"
#
#   EMAIL_PATTERN = ^ LOCAL_CHAR+ (\. LOCAL_CHAR+)* @
#                     DOMAIN_LABEL (\. DOMAIN_LABEL)+ $
#
# Only lowercase letters appear in the character classes, so any uppercase
# character fails the pattern — this is exactly how the contract enforces its
# lowercase rule (contracts comment: "No uppercase letter can match"). The
# overall length (MAX_EMAIL_LENGTH = 254) and local-part length
# (MAX_EMAIL_LOCAL_PART_LENGTH = 64) bounds from packages/contracts are enforced
# separately below, matching the contract's bounded-string + superRefine shape.
#
# bash ERE notes: the fragments use only portable constructs (the contracts file
# says the pattern "uses only portable constructs" so JS and the Rust regex
# engine accept the same strings); they translate 1:1 to POSIX ERE. The literal
# `]` must lead the bracket expression, so the class is written with `]` moved —
# instead we keep `]` out of the class entirely (it is not a member) and place
# `-` last so it is a literal hyphen, exactly as the contract does.
readonly EMAIL_LOCAL_CHAR="[a-z0-9!#\$%&'*+/=?^_\`{|}~-]"
readonly EMAIL_DOMAIN_LABEL='[a-z0-9]([a-z0-9-]*[a-z0-9])?'
readonly EMAIL_PATTERN="^${EMAIL_LOCAL_CHAR}+(\\.${EMAIL_LOCAL_CHAR}+)*@${EMAIL_DOMAIN_LABEL}(\\.${EMAIL_DOMAIN_LABEL})+\$"

# The RFC 5321 length bounds, from packages/contracts/src/constants/bounds.ts
# (MAX_EMAIL_LENGTH, MAX_EMAIL_LOCAL_PART_LENGTH).
readonly MAX_EMAIL_LENGTH=254
readonly MAX_EMAIL_LOCAL_PART_LENGTH=64

# The admin Role_Group name, from `@simtj/contracts` `ROLES[0]` and the
# CfnUserPoolGroup `groupName` in infrastructure/cdk/lib/stacks/auth-stack.ts.
readonly ADMIN_GROUP="simtj-admin"

usage() {
  cat >&2 <<'EOF'
usage: create-first-admin.sh --env <dev|demo> <email>

Bootstrap the first administrator for a SimTJ City Environment. Creates one
passwordless Cognito user and adds it to the simtj-admin group.

  --env <dev|demo>   target Environment (required)
  <email>            the administrator's email address (lowercase, required).
                     The ONLY source of the address is this positional argument.

The email must match the lowercase contracts Email pattern. The user must not
already exist in the pool. Must be run interactively from a TTY; it refuses to
run under CI or an agent. No password is set (email OTP sign-in); no secret is
printed.
EOF
}

# --- Parse arguments ----------------------------------------------------------
# Accept `--env <env>`/`--env=<env>` in any position and exactly one positional
# <email>. The email is taken ONLY from this positional argument.
ENV_NAME=""
EMAIL=""
EMAIL_SET=0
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
    --*)
      printf 'create-first-admin: unknown option %q\n' "$1" >&2
      usage
      exit 2
      ;;
    *)
      if [ "${EMAIL_SET}" -eq 1 ]; then
        printf 'create-first-admin: unexpected extra argument %q\n' "$1" >&2
        usage
        exit 2
      fi
      EMAIL="$1"
      EMAIL_SET=1
      shift
      ;;
  esac
done

if [ "${EMAIL_SET}" -ne 1 ] || [ -z "${EMAIL}" ]; then
  printf 'create-first-admin: missing required positional <email> argument.\n' >&2
  usage
  exit 2
fi
readonly ENV_NAME EMAIL

# --- Guard order (14.31, 14.32) ----------------------------------------------

# 1. Refuse to run unattended BEFORE any AWS call or credential resolution.
require_interactive

# 2. Validate the target Environment (exit 2 on anything but dev|demo).
require_env "${ENV_NAME}"

# 3. Validate the email against the EXACT lowercase contracts Email pattern.
#    Length bounds first (cheap and match the contract's bounded-string), then
#    the pattern, which also rejects any uppercase character (the lowercase
#    rule).
if [ "${#EMAIL}" -gt "${MAX_EMAIL_LENGTH}" ]; then
  printf 'create-first-admin: email is longer than %d characters.\n' "${MAX_EMAIL_LENGTH}" >&2
  exit 2
fi

# Local part = everything before the last "@". Compared against the contract's
# MAX_EMAIL_LOCAL_PART_LENGTH (RF-26).
email_local="${EMAIL%@*}"
if [ "${EMAIL}" = "${email_local}" ]; then
  # No "@" at all — not an address; the pattern below will also reject it, but
  # fail early with a clear message.
  printf 'create-first-admin: email is not a valid address.\n' >&2
  exit 2
fi
if [ "${#email_local}" -gt "${MAX_EMAIL_LOCAL_PART_LENGTH}" ]; then
  printf 'create-first-admin: email local part is longer than %d characters.\n' \
    "${MAX_EMAIL_LOCAL_PART_LENGTH}" >&2
  exit 2
fi

if ! [[ "${EMAIL}" =~ ${EMAIL_PATTERN} ]]; then
  printf 'create-first-admin: email does not match the lowercase contracts Email pattern.\n' >&2
  printf '  (the address must be lowercase and a well-formed email)\n' >&2
  exit 2
fi

# 4. Resolve the user pool id by NAME for this Environment. The physical name is
#    `simtj-<env>-users` (infrastructure/cdk/lib/stacks/auth-stack.ts:
#    `${config.lowerPrefix}users`). We list the pools and pick the one whose
#    Name matches exactly — no pool id is hardcoded, and no CDK/SSM read is
#    required. `list-user-pools` requires `--max-results`; 60 is its maximum per
#    page, enough for the handful of pools in an Environment's account.
readonly POOL_NAME="simtj-${ENV_NAME}-users"

pool_id="$(aws cognito-idp list-user-pools \
  --max-results 60 \
  --query "UserPools[?Name=='${POOL_NAME}'].Id | [0]" \
  --output text)"

if [ -z "${pool_id}" ] || [ "${pool_id}" = "None" ]; then
  printf 'create-first-admin: could not find a user pool named %q.\n' "${POOL_NAME}" >&2
  printf '  Is the Auth stack deployed for env=%s in this account/region?\n' "${ENV_NAME}" >&2
  exit 1
fi
readonly pool_id

# 5. Precondition: the user MUST NOT already exist. `admin-get-user` returns
#    non-zero with `UserNotFoundException` when the user is absent — that is the
#    only acceptable outcome here. A zero exit means the user EXISTS: a hard stop
#    with no change. Any other error (access denied, throttling, bad pool) is
#    also fatal and is surfaced.
get_user_stderr=""
if get_user_stderr="$(aws cognito-idp admin-get-user \
  --user-pool-id "${pool_id}" \
  --username "${EMAIL}" \
  2>&1 >/dev/null)"; then
  # Zero exit => the user already exists. Make no change.
  printf 'create-first-admin: a user with this email already exists in %q; no change made.\n' \
    "${POOL_NAME}" >&2
  exit 1
fi

# Non-zero exit: it must be exactly UserNotFoundException. Anything else (e.g.
# AccessDeniedException, a network/credential error) is fatal — we must not
# proceed on an ambiguous failure.
case "${get_user_stderr}" in
  *UserNotFoundException*) ;;
  *)
    printf 'create-first-admin: admin-get-user failed with an unexpected error:\n' >&2
    printf '  %s\n' "${get_user_stderr}" >&2
    exit 1
    ;;
esac

# 6. Create the user: passwordless (no password), email verified, suppress the
#    Cognito invitation message (A-26 / D-03 email OTP sign-in). The `sub` is
#    read back from the response.
printf 'create-first-admin: creating administrator in %q (env=%s)...\n' "${POOL_NAME}" "${ENV_NAME}" >&2

sub="$(aws cognito-idp admin-create-user \
  --user-pool-id "${pool_id}" \
  --username "${EMAIL}" \
  --user-attributes "Name=email,Value=${EMAIL}" "Name=email_verified,Value=true" \
  --message-action SUPPRESS \
  --query "User.Attributes[?Name=='sub'].Value | [0]" \
  --output text)"

if [ -z "${sub}" ] || [ "${sub}" = "None" ]; then
  printf 'create-first-admin: admin-create-user did not return a sub; aborting.\n' >&2
  exit 1
fi
readonly sub

# 7. Add the new user to the admin Role_Group.
aws cognito-idp admin-add-user-to-group \
  --user-pool-id "${pool_id}" \
  --username "${EMAIL}" \
  --group-name "${ADMIN_GROUP}"

# 8. Report the created user's sub and the Environment. No secret is printed.
printf '\ncreate-first-admin: administrator created.\n'
printf '  Environment: %s\n' "${ENV_NAME}"
printf '  Group:       %s\n' "${ADMIN_GROUP}"
printf '  sub:         %s\n' "${sub}"
